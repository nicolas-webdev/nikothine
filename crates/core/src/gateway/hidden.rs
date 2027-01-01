//! Reads a secret from standard input without showing it in a terminal.

use std::io::{IsTerminal, Read, Write};

use anyhow::{bail, ensure};
use rustix::termios::{
    LocalModes, OptionalActions, SpecialCodeIndex, Termios, tcgetattr, tcsetattr,
};

const MOST: usize = 8192;
const LONG: &str = "This is too long for an owner key";

struct Restore(Termios);

impl Drop for Restore {
    fn drop(&mut self) {
        let _ = tcsetattr(std::io::stdin(), OptionalActions::Now, &self.0);
    }
}

/// What is piped in, or one line typed in a terminal after `prompt`, without echo.
pub fn read_hidden(prompt: &str) -> anyhow::Result<String> {
    let stdin = std::io::stdin();
    let mut bytes = Vec::new();
    if !stdin.is_terminal() {
        stdin.lock().take(MOST as u64 + 1).read_to_end(&mut bytes)?;
    } else {
        let before = tcgetattr(&stdin)?;
        let mut quiet = before.clone();
        // Byte by byte and without signals, so that Ctrl-C gives the terminal its echo back.
        quiet
            .local_modes
            .remove(LocalModes::ECHO | LocalModes::ICANON | LocalModes::ISIG);
        quiet.special_codes[SpecialCodeIndex::VMIN] = 1;
        quiet.special_codes[SpecialCodeIndex::VTIME] = 0;
        let restore = Restore(before);
        tcsetattr(&stdin, OptionalActions::Flush, &quiet)?;
        eprint!("{prompt}");
        let _ = std::io::stderr().flush();
        let typed = typed(&mut stdin.lock(), &mut bytes);
        drop(restore);
        eprintln!();
        typed?;
    }
    ensure!(bytes.len() <= MOST, LONG);
    String::from_utf8(bytes).map_err(|_| anyhow::anyhow!("The owner key is not text"))
}

fn typed(input: &mut impl Read, bytes: &mut Vec<u8>) -> anyhow::Result<()> {
    let mut one = [0u8];
    while input.read(&mut one)? == 1 {
        match one[0] {
            b'\n' | b'\r' => break,
            3 | 4 | 26 | 28 => bail!("Cancelled"),
            8 | 127 => {
                // A whole character, also when it has several bytes.
                while bytes.pop().is_some_and(|b| b & 0xc0 == 0x80) {}
            }
            21 => bytes.clear(),
            byte => bytes.push(byte),
        }
        ensure!(bytes.len() <= MOST, LONG);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typing_can_be_corrected_and_cancelled() {
        let mut got = Vec::new();
        typed(&mut "x\u{15}abé\u{7f}c\rrest".as_bytes(), &mut got).unwrap();
        assert_eq!(got, b"abc");
        assert!(typed(&mut &b"ab\x03"[..], &mut Vec::new()).is_err());
    }
}
