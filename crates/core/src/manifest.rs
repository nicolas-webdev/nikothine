use serde_yaml_ng::Value;

use crate::model::Manifest;

pub fn parse(text: &str) -> Manifest {
    let Some(yaml) = frontmatter(text) else {
        return Manifest::default();
    };
    let map = match serde_yaml_ng::from_str::<Value>(yaml) {
        Ok(Value::Mapping(map)) => map,
        Ok(Value::Null) => return Manifest::default(),
        Ok(_) => return broken("the frontmatter is not a list of fields".into()),
        Err(e) => return broken(e.to_string()),
    };
    let text_of = |key: &str| {
        map.get(key)
            .and_then(Value::as_str)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    let mut fields: Vec<String> = map
        .keys()
        .filter_map(|k| k.as_str().map(String::from))
        .collect();
    fields.sort();
    Manifest {
        name: text_of("name"),
        description: text_of("description"),
        fields,
        disable_model_invocation: map
            .get("disable-model-invocation")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        error: None,
    }
}

fn broken(error: String) -> Manifest {
    Manifest {
        error: Some(error),
        ..Manifest::default()
    }
}

fn frontmatter(text: &str) -> Option<&str> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let rest = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))?;
    let mut at = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return Some(&rest[..at]);
        }
        at += line.len();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_fields_and_flags() {
        let m = parse(
            "---\r\nname: a\r\ndescription: 'b'\r\ndisable-model-invocation: true\r\n---\r\nbody",
        );
        assert_eq!(m.name.as_deref(), Some("a"));
        assert_eq!(m.description.as_deref(), Some("b"));
        assert!(m.disable_model_invocation);
        assert_eq!(
            m.fields,
            ["description", "disable-model-invocation", "name"]
        );
    }

    #[test]
    fn a_missing_header_is_not_an_error_and_a_broken_one_is() {
        assert_eq!(parse("# Title\n---\n"), Manifest::default());
        assert!(parse("---\nname: [a\n---\n").error.is_some());
    }
}
