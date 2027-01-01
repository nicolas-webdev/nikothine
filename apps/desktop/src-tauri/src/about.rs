//! The fixed pages that About and the Help menu open. The window names a page, never an address.

use std::process::Command;

const PAGES: [(&str, &str, &str); 5] = [
    (
        "website",
        "nikothine Website",
        "https://nicolas-webdev.github.io/nikothine",
    ),
    (
        "docs",
        "nikothine Documentation",
        "https://nicolas-webdev.github.io/nikothine/docs",
    ),
    (
        "changelog",
        "Changelog",
        "https://nicolas-webdev.github.io/nikothine/changelog",
    ),
    (
        "issue",
        "Report an Issue…",
        "https://github.com/nicolas-webdev/nikothine/issues/new",
    ),
    (
        "license",
        "License",
        "https://github.com/nicolas-webdev/nikothine/blob/main/LICENSE",
    ),
];

/// The pages in the Help menu, in order.
pub fn help() -> impl Iterator<Item = (&'static str, &'static str)> {
    ["docs", "website", "changelog", "issue"]
        .into_iter()
        .filter_map(|id| PAGES.iter().find(|p| p.0 == id))
        .map(|&(id, label, _)| (id, label))
}

fn address(page: &str) -> Option<&'static str> {
    PAGES.iter().find(|p| p.0 == page).map(|p| p.2)
}

pub fn open(page: &str) -> Result<(), String> {
    let url = address(page).ok_or("This page is not available.")?;
    let opened = Command::new("/usr/bin/open").arg(url).status();
    if !opened.is_ok_and(|s| s.success()) {
        return Err(format!(
            "Could not open the page. Visit {url} in your browser."
        ));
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
        for (id, _, url) in PAGES {
            assert_eq!(address(id), Some(url));
            assert!(
                url.starts_with("https://nicolas-webdev.github.io/nikothine")
                    || url.starts_with("https://github.com/nicolas-webdev/nikothine/")
            );
        }
        for other in ["", "https://example.com", "file:///etc/passwd", "docs/../x"] {
            assert!(open(other).is_err());
        }
        assert_eq!(help().count(), 4);
    }

    #[test]
    fn every_page_of_the_window_is_listed() {
        let window = include_str!("../../src/about.tsx");
        for (id, _, _) in PAGES {
            assert!(window.contains(&format!("page: \"{id}\"")), "{id}");
        }
        assert_eq!(window.matches("{ page: \"").count(), PAGES.len());
    }
}
