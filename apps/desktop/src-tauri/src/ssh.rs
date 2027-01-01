//! A single, explicitly selected SSH connection. OpenSSH owns authentication,
//! host keys, aliases and jump hosts. The webview cannot supply shell arguments.
use std::process::Stdio;
use std::time::Duration;

use nikothine_core::machine::{HELLO, MAX_REQUEST, Request, ssh_command, valid_destination};
use serde::Deserialize;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::time::timeout;

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Destination {
    pub host: String,
    pub port: Option<u16>,
}

// Only this constant is ever interpreted by the remote shell. An installed
// copy of the Mac app can answer without a separate CLI installation.
const START: &str = r#"exec /bin/sh -c '
for program in "$HOME/.local/bin/nikothine" "$HOME/.cargo/bin/nikothine" "$HOME/Applications/nikothine.app/Contents/MacOS/nikothine-desktop" /Applications/nikothine.app/Contents/MacOS/nikothine-desktop; do
  if [ -x "$program" ]; then exec "$program" machine; fi
done
if command -v nikothine >/dev/null 2>&1; then exec nikothine machine; fi
echo nikothine/missing
'"#;

impl Destination {
    fn command(&self) -> Result<Command, String> {
        valid_destination(&self.host, self.port)?;
        let mut ssh = Command::from(ssh_command(&self.host, self.port, START)?);
        ssh.kill_on_drop(true);
        Ok(ssh)
    }
}

pub struct Remote {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    lost: bool,
    /// What the last scan said about the helper on that machine.
    installs: bool,
    environments: bool,
    batch_changes: bool,
}

const CONNECTION: &str = "SSH could not connect. Check the host and port, then verify the host key and key-based sign-in in Terminal.";
const LOST: &str = "The SSH connection closed. Reconnect to read this machine again.";
const OLDER: &str =
    "That machine has an older nikothine. Update it in Machines, then connect again.";
const UNCERTAIN: &str = "SSH closed before confirming the change. Reconnect and check Repair history before trying again.";

impl Remote {
    pub fn disconnected(&self) -> bool {
        self.lost
    }

    pub async fn close(mut self) {
        // EOF gives the helper time to stop its agent and remove temporary
        // files. kill_on_drop still bounds shutdown if the network went away.
        drop(self.input);
        let _ = timeout(Duration::from_secs(4), self.child.wait()).await;
    }

    pub async fn connect(destination: Destination) -> Result<Self, String> {
        Self::start(destination.command()?).await
    }

    pub(crate) async fn start(mut command: Command) -> Result<Self, String> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| "Could not start OpenSSH.".to_string())?;
        let mut remote = Self {
            input: child.stdin.take().ok_or(CONNECTION)?,
            output: BufReader::new(child.stdout.take().ok_or(CONNECTION)?),
            child,
            lost: false,
            installs: false,
            environments: false,
            batch_changes: false,
        };
        match timeout(Duration::from_secs(12), remote.line(256)).await {
            Ok(Ok(line)) if line == HELLO.as_bytes() => Ok(remote),
            Ok(Ok(line)) if line == b"nikothine/missing" => Err("SSH connected, but nikothine is missing. Install the app in Applications or the CLI in ~/.local/bin on that machine.".into()),
            Ok(Ok(_)) => Err("Unexpected SSH reply. Check the nikothine version and remove shell startup messages on that machine.".into()),
            _ => Err(CONNECTION.into()),
        }
    }

    async fn line(&mut self, limit: u64) -> std::io::Result<Vec<u8>> {
        let mut line = Vec::new();
        (&mut self.output)
            .take(limit)
            .read_until(b'\n', &mut line)
            .await?;
        if line.pop() != Some(b'\n') {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
        Ok(line)
    }

    pub async fn ask(&mut self, request: Request) -> Result<Value, String> {
        if self.lost {
            return Err(LOST.into());
        }
        if !self.environments
            && matches!(
                request,
                Request::PreviewEnvironment { .. } | Request::ApplyEnvironment { .. }
            )
        {
            return Err(OLDER.into());
        }
        if (request.is_recent() && !self.installs) || (request.is_batch() && !self.batch_changes) {
            return Err(OLDER.into());
        }
        let mut bytes = serde_json::to_vec(&request).map_err(|_| "Invalid machine request.")?;
        bytes.push(b'\n');
        if bytes.len() > MAX_REQUEST as usize {
            return Err("This request is too large to send over SSH.".into());
        }
        let send = async {
            self.input.write_all(&bytes).await.ok()?;
            let line = self.line(64 * 1024 * 1024).await.ok()?;
            serde_json::from_slice::<Result<Value, String>>(&line).ok()
        };
        if let Ok(Some(reply)) = timeout(Duration::from_secs(90), send).await {
            if let (Request::Scan, Ok(found)) = (&request, &reply) {
                self.installs = found["installs"] == true;
                self.environments = found["environments"] == true;
                self.batch_changes = found["batch_changes"] == true;
            }
            return reply;
        }
        // A partial response cannot be paired with the next request. Never
        // reconnect or replay a write on the user's behalf.
        self.lost = true;
        let _ = self.child.kill().await;
        Err(if request.writes() { UNCERTAIN } else { LOST }.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_a_destination_and_a_port() {
        for host in [
            "",
            "-V",
            "a@-p",
            "a@b@c",
            "a b",
            "a;id",
            "x\ny",
            "$(id)",
            "host:22",
            "ssh://host",
            "x@",
        ] {
            let destination = Destination {
                host: host.into(),
                port: None,
            };
            assert!(destination.command().is_err());
        }
        for host in [
            "lab-1",
            "dev@server.local",
            "127.0.0.1",
            "::1",
            "user@2001:db8::1",
        ] {
            let dest = Destination {
                host: host.into(),
                port: Some(2202),
            };
            let command = dest.command().unwrap();
            let args: Vec<_> = command
                .as_std()
                .get_args()
                .map(|s| s.to_str().unwrap())
                .collect();
            assert!(args.ends_with(&["-p", "2202", "--", host, START]));
            for required in [
                "-oBatchMode=yes",
                "-oStrictHostKeyChecking=yes",
                "-oForwardAgent=no",
                "-oClearAllForwardings=yes",
            ] {
                assert!(args.contains(&required));
            }
        }
    }

    #[test]
    fn a_truncated_write_reply_never_reaches_the_next_call() {
        tauri::async_runtime::block_on(async {
            let mut fixture = Command::new("/bin/sh");
            fixture.args(["-c", "echo nikothine/1; read -r line; printf PRIVATE"]);
            let mut remote = Remote::start(fixture).await.unwrap();
            let reply = remote.ask(Request::Undo { id: "old".into() }).await;
            assert_eq!(reply.unwrap_err(), UNCERTAIN);
            assert!(remote.disconnected());
            assert_eq!(remote.ask(Request::Scan).await.unwrap_err(), LOST);
        });
    }

    #[test]
    fn an_older_helper_never_gets_a_request_that_would_end_the_connection() {
        tauri::async_runtime::block_on(async {
            for (scan, known, batches) in [
                ("{}", false, false),
                (r#"{"installs":true}"#, true, false),
                (r#"{"installs":true,"batch_changes":true}"#, true, true),
            ] {
                let mut fixture = Command::new("/bin/sh");
                let script = format!(
                    r#"echo nikothine/1; while read -r line; do case "$line" in *scan*) echo '{{"Ok":{scan}}}';; *) echo '{{"Ok":"answer"}}';; esac; done"#
                );
                fixture.args(["-c", &script]);
                let mut remote = Remote::start(fixture).await.unwrap();
                remote.ask(Request::Scan).await.unwrap();
                let audit = remote.ask(Request::Audit).await;
                assert_eq!(audit.is_ok(), known);
                assert!(known || audit.unwrap_err() == OLDER);
                for request in [
                    Request::PreviewCopies { skills: vec![] },
                    Request::SyncCopies {
                        skills: vec![],
                        stamp: String::new(),
                    },
                    Request::ShareFiles { files: vec![] },
                    Request::PreviewMissing { files: vec![] },
                    Request::ReceiveMissing {
                        files: vec![],
                        stamp: String::new(),
                    },
                    Request::PreviewServers { actions: vec![] },
                    Request::ChangeServers {
                        actions: vec![],
                        stamp: String::new(),
                    },
                ] {
                    let answer = remote.ask(request).await;
                    assert_eq!(answer.is_ok(), batches);
                    assert!(batches || answer.unwrap_err() == OLDER);
                }
                assert!(!remote.disconnected());
                assert_eq!(remote.ask(Request::Usage).await.unwrap(), "answer");
            }
        });
    }

    #[test]
    fn checks_the_handshake_before_accepting_requests() {
        tauri::async_runtime::block_on(async {
            for output in ["nikothine/0", "nikothine/missing", "PRIVATE"] {
                let mut command = Command::new("/bin/echo");
                command.arg(output);
                let error = Remote::start(command).await.err().unwrap();
                assert!(!error.contains("PRIVATE"));
                assert_eq!(error.contains("Applications"), output.ends_with("missing"));
            }
        });
    }
}
