//! Asks macOS to confirm that a person is at the Mac before an owner key is used.
//!
//! Agents run as the same user as nikothine and can start `nikothine gateway login` themselves.
//! Without this check such an agent could sign in to the dashboard and approve its own actions.
//!
//! Limits, honestly:
//! - This is a check inside nikothine, not one that the Keychain enforces. Binding the item to
//!   Touch ID (`SecAccessControl` with user presence) needs the data protection keychain, and
//!   that needs an entitlement which an ad hoc signed app cannot have.
//! - A program that runs as the same user and sets out to steal the key can get around the
//!   check: it can read the Keychain item the way `keychain.rs` does, attach to or patch an
//!   unsigned nikothine, or catch the one-minute sign-in link on its way to the browser. The
//!   check stops an agent that merely runs nikothine's own commands.
//! - The prompt cannot tell who asked. A person who confirms a prompt they did not expect lets
//!   that request through.
//! - An agent that controls the browser can use a dashboard session that is already open there.
//! - On Linux there is no such check, and the key sits in a 0600 file.

/// What the person answered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Presence {
    Confirmed,
    Cancelled,
    /// macOS could not ask, for example over SSH.
    Unavailable,
}

#[cfg(target_os = "macos")]
pub use mac::confirm;

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;
    use std::sync::mpsc;
    use std::time::Duration;

    use block2::{DynBlock, RcBlock};
    use core_foundation::base::TCFType;
    use core_foundation::string::CFString;
    use objc2::msg_send;
    use objc2::rc::{Retained, autoreleasepool};
    use objc2::runtime::{AnyClass, AnyObject, Bool};

    use super::Presence;

    #[link(name = "LocalAuthentication", kind = "framework")]
    unsafe extern "C" {}

    /// `LAPolicyDeviceOwnerAuthentication`: Touch ID, an Apple Watch or the login password.
    const DEVICE_OWNER: isize = 2;
    const PATIENCE: Duration = Duration::from_secs(120);

    /// `reason` completes the sentence "nikothine is trying to …".
    pub fn confirm(reason: &str) -> Presence {
        autoreleasepool(|_| match context() {
            Some(context) => evaluate(&context, reason),
            None => Presence::Unavailable,
        })
    }

    fn context() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"LAContext")?;
        // SAFETY: `new` on LAContext returns a retained instance.
        unsafe { msg_send![class, new] }
    }

    fn outcome(confirmed: bool, code: isize) -> Presence {
        match code {
            _ if confirmed => Presence::Confirmed,
            // Failed, cancelled by the person, fallback, cancelled by the system or the app.
            -1 | -2 | -3 | -4 | -9 => Presence::Cancelled,
            _ => Presence::Unavailable,
        }
    }

    fn evaluate(context: &AnyObject, reason: &str) -> Presence {
        let reason = CFString::new(reason);
        let (send, answer) = mpsc::channel();
        let reply = RcBlock::new(move |ok: Bool, error: *mut AnyObject| {
            // SAFETY: LocalAuthentication passes nil or a valid NSError.
            let code: isize = match unsafe { error.as_ref() } {
                Some(error) => unsafe { msg_send![error, code] },
                None => 0,
            };
            let _ = send.send(outcome(ok.as_bool(), code));
        });
        // SAFETY: the arguments have the types that LAContext declares. CFString is toll-free
        // bridged to NSString, and the context copies the block.
        unsafe {
            let reason = reason.as_concrete_TypeRef().cast::<c_void>() as *const AnyObject;
            let reply: &DynBlock<dyn Fn(Bool, *mut AnyObject)> = &reply;
            let _: () = msg_send![
                context,
                evaluatePolicy: DEVICE_OWNER,
                localizedReason: reason,
                reply: reply
            ];
        }
        // The reply comes on a private queue, so waiting here is fine.
        let got = answer.recv_timeout(PATIENCE);
        // SAFETY: `invalidate` takes no arguments. It also closes a prompt left open.
        let _: () = unsafe { msg_send![context, invalidate] };
        got.unwrap_or(Presence::Cancelled)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn the_framework_answers_without_a_prompt() {
            autoreleasepool(|_| {
                let context = context().expect("LAContext");
                // SAFETY: a BOOL property of LAContext. With it set, no prompt appears.
                let _: () = unsafe { msg_send![&*context, setInteractionNotAllowed: true] };
                // `Cancelled` would also be the answer after waiting in vain.
                assert_eq!(evaluate(&context, "test nikothine"), Presence::Unavailable);
            });
            assert_eq!(outcome(true, 0), Presence::Confirmed);
            assert_eq!(outcome(false, -2), Presence::Cancelled);
            assert_eq!(outcome(false, -1004), Presence::Unavailable);
        }
    }
}
