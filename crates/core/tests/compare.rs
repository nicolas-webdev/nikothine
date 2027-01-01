use std::fs;

use nikothine_core::compare::{Side, compare};
use nikothine_core::{Env, scan};

#[test]
fn shows_changed_lines_of_two_copies_and_opens_nothing_else() {
    let home = tempfile::tempdir().unwrap();
    let root = home.path().canonicalize().unwrap();
    let write = |folder: &str, text: &str| {
        let folder = root.join(folder);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("SKILL.md"), text).unwrap();
        folder
    };
    let head = "---\nname: a\ndescription: d\n---\n";
    let first = write(".claude/skills/a", &format!("{head}same\nold\n"));
    let second = write(".codex/skills/a", &format!("{head}same\nnew\n"));
    let secret = write("private", "secret");

    let scan = scan(&Env::new(&root, Vec::new()));
    let hunks = compare(&scan, &first, &second).unwrap();
    let changed: Vec<_> = hunks[0]
        .lines
        .iter()
        .filter(|l| l.side != Side::Both)
        .collect();
    assert_eq!(hunks.len(), 1);
    assert_eq!(
        (changed[0].side, changed[0].text.as_str()),
        (Side::First, "old")
    );
    assert_eq!(
        (changed[1].side, changed[1].text.as_str()),
        (Side::Second, "new")
    );
    assert!(compare(&scan, &first, &first).unwrap().is_empty());
    assert!(compare(&scan, &first, &secret).is_err());
}
