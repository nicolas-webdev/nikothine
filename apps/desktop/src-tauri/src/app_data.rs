//! The window's durable data. It always lives on this Mac, also while an SSH machine is selected.
use nikothine_core::Env;
use nikothine_core::app_data::{self, Change, Entries, Snapshot, Written};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Open { legacy: Entries },
    Read { stamp: String },
    Take { key: String, expected: String },
    Write { stamp: String, changes: Vec<Change> },
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Answer {
    Opened(Snapshot),
    Read(Option<Snapshot>),
    Written(Written),
    Taken(bool),
}

fn answer(env: &Env, request: Request) -> anyhow::Result<Answer> {
    Ok(match request {
        Request::Open { legacy } => Answer::Opened(app_data::open(env, legacy)?),
        Request::Take { key, expected } => Answer::Taken(app_data::take(env, &key, &expected)?),
        Request::Read { stamp } => Answer::Read(app_data::since(env, &stamp)?),
        Request::Write { stamp, changes } => {
            Answer::Written(app_data::write(env, &stamp, changes)?)
        }
    })
}

#[tauri::command]
pub async fn app_data(request: Request) -> Result<Answer, String> {
    tokio::task::spawn_blocking(move || {
        Env::current()
            .and_then(|env| answer(&env, request))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|_| "Could not reach nikothine's data folder.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    #[test]
    fn speaks_the_shape_the_window_uses() {
        let dir = tempfile::tempdir().unwrap();
        let env = Env::new(dir.path(), vec![]);
        let ask = |request: Value| -> Value {
            serde_json::to_value(answer(&env, serde_json::from_value(request).unwrap()).unwrap())
                .unwrap()
        };
        let opened = ask(json!({"op": "open", "legacy": {"a": "1"}}));
        assert_eq!(opened["entries"], json!({"a": "1"}));
        let stamp = &opened["stamp"];
        assert_eq!(ask(json!({"op": "read", "stamp": stamp})), Value::Null);
        let done = ask(json!({"op": "write", "stamp": stamp, "changes": [
            {"key": "a", "expected": "1", "value": null},
            {"key": "b", "expected": null, "value": "2"},
        ]}));
        assert_eq!(done["conflicts"], json!([]));
        assert_eq!(done["entries"], Value::Null);
        let take = json!({"op": "take", "key": "b", "expected": "2"});
        assert_eq!(
            ask(json!({"op": "read", "stamp": stamp}))["entries"],
            json!({"b": "2"})
        );
        assert_eq!(ask(take.clone()), json!(true));
        assert_eq!(ask(take), json!(false));
    }
}
