// Shared by build.rs and the updater, so it uses nothing but std.

/// A repository address without the credentials that it may have carried.
/// `None` for transports that nikothine does not fetch from.
fn clean_source_url(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.len() > 1024
        || raw.starts_with('-')
        || raw.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return None;
    }
    if raw.starts_with('/') {
        return Some(raw.to_owned());
    }
    let host_ok = |host: &str| {
        host.starts_with(|c: char| c.is_ascii_alphanumeric())
            && host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-_:".contains(&b))
    };
    let user_ok = |user: &str| {
        user.starts_with(|c: char| c.is_ascii_alphanumeric())
            && user
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    if let Some((scheme, rest)) = raw.split_once("://") {
        let scheme = scheme.to_ascii_lowercase();
        let rest = rest.split(['?', '#']).next().unwrap_or_default();
        if scheme == "file" {
            return rest.starts_with('/').then(|| format!("file://{rest}"));
        }
        let (authority, path) = rest.split_once('/')?;
        let (userinfo, host) = match authority.rsplit_once('@') {
            Some((userinfo, host)) => (Some(userinfo), host),
            None => (None, authority),
        };
        if !host_ok(host) || path.is_empty() {
            return None;
        }
        return match scheme.as_str() {
            "https" => Some(format!("https://{host}/{path}")),
            "ssh" => {
                // The SSH user names the account. Only a password is a secret.
                let user = userinfo
                    .and_then(|u| u.split(':').next())
                    .filter(|u| user_ok(u));
                Some(match user {
                    Some(user) => format!("ssh://{user}@{host}/{path}"),
                    None => format!("ssh://{host}/{path}"),
                })
            }
            _ => None,
        };
    }
    // git@host:owner/repo. `ext::` and other remote helpers are refused.
    let (left, path) = raw.split_once(':')?;
    if path.is_empty() || path.starts_with(':') || left.contains('/') {
        return None;
    }
    let (user, host) = match left.rsplit_once('@') {
        Some((user, host)) => (Some(user), host),
        None => (None, left),
    };
    if !host_ok(host) || user.is_some_and(|u| !user_ok(u)) {
        return None;
    }
    Some(raw.to_owned())
}

/// The default GitHub Pages address of a repository on github.com.
fn pages_address(repository: &str) -> Option<String> {
    let (owner, name) = repository.strip_prefix("https://github.com/")?.split_once('/')?;
    if owner.is_empty() || name.is_empty() || name.contains('/') {
        return None;
    }
    let host = format!("{}.github.io", owner.to_ascii_lowercase());
    Some(if name.eq_ignore_ascii_case(&host) {
        format!("https://{host}")
    } else {
        format!("https://{host}/{name}")
    })
}
