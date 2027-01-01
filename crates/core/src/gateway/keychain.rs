//! Owner keys in the login Keychain, as generic passwords.
//!
//! The secret itself goes through `/usr/bin/security`. The command and the app are two
//! programs, both ad hoc signed, and every update changes their signatures. An item that one of
//! them made directly would make macOS ask for the Keychain password in the other and again
//! after each update, on top of the Touch ID prompt. The price is that other programs of the
//! same user can read the item through `/usr/bin/security` too; see `presence.rs`.
//! Listing which gateways have a key reads only attributes, which never prompts.

use std::ffi::{CStr, OsStr, c_void};
use std::fmt::Write as _;
use std::io::Write as _;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use anyhow::{Context, anyhow, bail, ensure};
use core_foundation::array::CFArray;
use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::CFString;

use super::owner::OwnerStore;

const SERVICE: &str = "nikothine-gateway-owner";
const TOOL: &str = "/usr/bin/security";
/// `errSecItemNotFound`, and what `/usr/bin/security` exits with then.
const NOT_FOUND: i32 = -25300;
const EXIT_NOT_FOUND: i32 = 44;

type Ref = *const c_void;

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    static kSecClass: Ref;
    static kSecClassGenericPassword: Ref;
    static kSecAttrService: Ref;
    static kSecAttrAccount: Ref;
    static kSecMatchLimit: Ref;
    static kSecMatchLimitAll: Ref;
    static kSecReturnAttributes: Ref;
    fn SecItemCopyMatching(query: Ref, result: *mut Ref) -> i32;
}

/// The home that the user database names, whatever `HOME` says.
fn account_home() -> Option<PathBuf> {
    let mut buffer = vec![0 as libc::c_char; 16 << 10];
    // SAFETY: passwd is plain data, and getpwuid_r fills it with pointers into `buffer`.
    unsafe {
        let mut entry: libc::passwd = std::mem::zeroed();
        let mut found = std::ptr::null_mut();
        let status = libc::getpwuid_r(
            libc::geteuid(),
            &mut entry,
            buffer.as_mut_ptr(),
            buffer.len(),
            &mut found,
        );
        if status != 0 || found.is_null() || entry.pw_dir.is_null() {
            return None;
        }
        let dir = CStr::from_ptr(entry.pw_dir).to_bytes();
        Some(PathBuf::from(OsStr::from_bytes(dir)))
    }
}

/// Whether `home` is the user's own. Tests and fixtures run with another `HOME`.
pub fn belongs_to(home: &Path) -> bool {
    let Some(own) = account_home() else {
        return true;
    };
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_owned());
    own == home || real(&own) == real(home)
}

pub struct Keychain;

fn constant(value: Ref) -> CFString {
    // SAFETY: only called with the CFString constants of Security.framework.
    unsafe { CFString::wrap_under_get_rule(value.cast()) }
}

fn tool(args: &[&str], input: Option<&str>) -> anyhow::Result<Output> {
    let mut command = Command::new(TOOL);
    command
        .args(args)
        .env_clear()
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(home) = account_home() {
        command.env("HOME", home);
    }
    let failed = "Could not reach the Keychain";
    let mut child = command.spawn().context(failed)?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(input.as_bytes()).context(failed)?;
    }
    child.wait_with_output().context(failed)
}

fn missing(output: &Output) -> bool {
    output.status.code() == Some(EXIT_NOT_FOUND)
}

/// The command for `security -i`, so that the key is never an argument that `ps` shows.
fn add_command(origin: &str, key: &str) -> anyhow::Result<String> {
    ensure!(
        origin.len() <= 300 && !origin.contains(['"', '\'', '\\', ' ', '\n']),
        "This address cannot be kept in the Keychain"
    );
    let mut hex = String::with_capacity(key.len() * 2);
    for byte in key.bytes() {
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(format!(
        "add-generic-password -U -s {SERVICE} -a \"{origin}\" -l \"nikothine gateway owner key\" -X {hex}\n"
    ))
}

/// Reads `password: "text"` or `password: 0xABCD  "…"` from `find-generic-password -g`.
fn password(said: &[u8]) -> Option<String> {
    let line = said
        .split(|&b| b == b'\n')
        .find_map(|l| l.strip_prefix(b"password: "))?;
    let bytes = if let Some(hex) = line.strip_prefix(b"0x") {
        let hex: Vec<u8> = hex.iter().copied().take_while(|b| *b != b' ').collect();
        if hex.len() % 2 != 0 {
            return None;
        }
        hex.chunks(2)
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
            .collect::<Option<Vec<u8>>>()?
    } else {
        line.strip_prefix(b"\"")?.strip_suffix(b"\"")?.to_vec()
    };
    String::from_utf8(bytes).ok()
}

impl OwnerStore for Keychain {
    fn origins(&self) -> anyhow::Result<Vec<String>> {
        // SAFETY: the constants live as long as the program. A successful call hands over one
        // retained array of dictionaries.
        unsafe {
            let query = CFDictionary::from_CFType_pairs(&[
                (
                    constant(kSecClass),
                    constant(kSecClassGenericPassword).as_CFType(),
                ),
                (
                    constant(kSecAttrService),
                    CFString::new(SERVICE).as_CFType(),
                ),
                (
                    constant(kSecMatchLimit),
                    constant(kSecMatchLimitAll).as_CFType(),
                ),
                (
                    constant(kSecReturnAttributes),
                    CFBoolean::true_value().as_CFType(),
                ),
            ]);
            let mut result: Ref = std::ptr::null();
            let status = SecItemCopyMatching(query.as_concrete_TypeRef().cast(), &mut result);
            if status == NOT_FOUND {
                return Ok(Vec::new());
            }
            ensure!(
                status == 0 && !result.is_null(),
                "Could not read the Keychain ({status})"
            );
            let found = CFArray::<CFType>::wrap_under_create_rule(result.cast());
            let account = constant(kSecAttrAccount);
            let mut origins: Vec<String> = found
                .iter()
                .filter_map(|item| {
                    let item = item.downcast::<CFDictionary>()?;
                    let value = item.find(account.as_CFTypeRef())?;
                    let value = CFType::wrap_under_get_rule(*value);
                    Some(value.downcast::<CFString>()?.to_string())
                })
                .collect();
            origins.sort();
            origins.dedup();
            Ok(origins)
        }
    }

    fn get(&self, origin: &str) -> anyhow::Result<Option<String>> {
        let output = tool(
            &["find-generic-password", "-s", SERVICE, "-a", origin, "-g"],
            None,
        )?;
        if missing(&output) {
            return Ok(None);
        }
        ensure!(
            output.status.success(),
            "Could not read the owner key from the Keychain. Unlock the login Keychain and try again"
        );
        password(&output.stderr)
            .map(Some)
            .ok_or_else(|| anyhow!("The owner key in the Keychain cannot be read. Save it again"))
    }

    fn put(&self, origin: &str, key: &str) -> anyhow::Result<()> {
        let output = tool(&["-i"], Some(&add_command(origin, key)?))?;
        // `security -i` does not always pass on a failure, so look at what is there now.
        if !output.status.success() || self.get(origin)?.as_deref() != Some(key) {
            bail!(
                "Could not save the owner key in the Keychain. Unlock the login Keychain and try again"
            );
        }
        Ok(())
    }

    fn remove(&self, origin: &str) -> anyhow::Result<bool> {
        let output = tool(
            &["delete-generic-password", "-s", SERVICE, "-a", origin],
            None,
        )?;
        if missing(&output) {
            return Ok(false);
        }
        ensure!(
            output.status.success(),
            "Could not remove the owner key from the Keychain"
        );
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_security_prints() {
        assert_eq!(password(b"password: \"a\"b c\"\n").unwrap(), "a\"b c");
        assert_eq!(
            password(b"password: 0x61C3A9  \"a\\303\\251\"\n").unwrap(),
            "aé"
        );
        assert_eq!(password(b"password: \n"), None);
        assert_eq!(password(b"nothing"), None);
    }

    #[test]
    fn the_key_travels_as_hex() {
        let line = add_command("https://a.example", "k\"\n").unwrap();
        assert!(line.ends_with("-X 6b220a\n") && line.matches('\n').count() == 1);
        assert!(add_command("https://a\" -A", "k").is_err());
    }

    #[test]
    fn a_fixture_home_is_not_the_users() {
        assert!(!belongs_to(tempfile::tempdir().unwrap().path()));
    }
}
