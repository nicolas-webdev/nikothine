//! The fixed pages that About and the Help menu open. The window names a page, never an address.

use crate::language::{Language, current};
use std::process::Command;

/// The pages in the Help menu, in order.
pub fn help(language: Language) -> [(&'static str, &'static str); 4] {
    let labels = language.labels();
    [
        ("docs", labels.docs),
        ("website", labels.website),
        ("changelog", labels.changelog),
        ("issue", labels.issue),
    ]
}

fn address(page: &str, language: Language) -> Option<String> {
    let base = "https://nicolas-webdev.github.io/nikothine";
    let prefix = language.site_prefix();
    Some(match page {
        "website" => format!("{base}{prefix}/"),
        "docs" => format!("{base}{prefix}/docs"),
        "gateway" => format!("{base}{prefix}/docs/gateway"),
        "changelog" => format!("{base}{prefix}/changelog"),
        "issue" => "https://github.com/nicolas-webdev/nikothine/issues/new".into(),
        "license" => "https://github.com/nicolas-webdev/nikothine/blob/main/LICENSE".into(),
        _ => return None,
    })
}

pub fn open(page: &str) -> Result<(), String> {
    let language = current();
    let labels = language.labels();
    let url = address(page, language).ok_or(labels.unavailable)?;
    let opened = Command::new("/usr/bin/open").arg(&url).status();
    if !opened.is_ok_and(|s| s.success()) {
        return Err(labels.browser.replace("{url}", &url));
    }
    Ok(())
}

#[tauri::command]
pub async fn open_about_link(page: String) -> Result<(), String> {
    open(&page)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_pages_open() {
        for language in [Language::En, Language::Ja] {
            for (id, _) in help(language) {
                let url = address(id, language).unwrap();
                assert!(
                    url.starts_with(&format!(
                        "https://nicolas-webdev.github.io/nikothine{}/",
                        language.site_prefix()
                    )) || url.starts_with("https://github.com/nicolas-webdev/nikothine/")
                );
            }
            for other in ["", "https://example.com", "file:///etc/passwd", "docs/../x"] {
                assert!(address(other, language).is_none());
            }
        }
        assert_eq!(
            address("docs", Language::Ja).unwrap(),
            "https://nicolas-webdev.github.io/nikothine/ja/docs"
        );
        assert_eq!(
            address("gateway", Language::En).unwrap(),
            nikothine_core::gateway::DOCS_URL
        );
        assert_eq!(
            address("gateway", Language::Ja).unwrap(),
            "https://nicolas-webdev.github.io/nikothine/ja/docs/gateway"
        );
        assert_eq!(
            address("license", Language::Ja),
            address("license", Language::En)
        );
    }

    #[test]
    fn every_page_of_the_window_is_listed() {
        let window = include_str!("../../src/about.tsx");
        for (id, _) in help(Language::En)
            .into_iter()
            .chain([("license", "License")])
        {
            assert!(window.contains(&format!("page: \"{id}\"")), "{id}");
            assert!(address(id, Language::Ja).is_some());
        }
        assert_eq!(
            window.matches("{ page: \"").count(),
            help(Language::En).len() + 1
        );
    }
}
