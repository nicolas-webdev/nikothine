use std::fs;
use std::io::{BufReader, Read};

use nikothine_core::{
    Env,
    machine::{HELLO, MAX_REQUEST, serve},
    profiles::setup::for_transfer,
};
use serde_json::{Value, json};

fn call(env: &Env, requests: &[Value]) -> Vec<Value> {
    let mut bytes = Vec::new();
    for request in requests {
        serde_json::to_writer(&mut bytes, request).unwrap();
        bytes.push(b'\n');
    }
    let mut out = Vec::new();
    serve(env, &bytes[..], &mut out).unwrap();
    let answer = String::from_utf8(out).unwrap();
    assert!(!answer.contains("PRIVATE"));
    let mut lines = answer.lines();
    assert_eq!(lines.next(), Some(HELLO));
    let replies: Vec<_> = lines
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(replies.len(), requests.len());
    replies
}

#[test]
fn zapier_is_registered_only_on_the_selected_machine_without_exporting_the_url() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir(env.home.join(".codex")).unwrap();
    fs::write(env.home.join(".codex/config.toml"), "model = 'PRIVATE'\n").unwrap();
    let scan = json!({"op":"scan"});
    let preview = json!({"op":"preview_zapier","agents":["codex"]});
    let before = call(&env, &[scan.clone(), preview]);
    let stamp = before[1]["Ok"]["stamp"].as_str().unwrap();
    let add = json!({"op":"add_zapier","agents":["codex"],"stamp":stamp});
    let after = call(&env, &[add, scan]);
    assert!(after[0]["Ok"]["id"].is_string());
    let server = &after[1]["Ok"]["scan"]["servers"][0];
    assert_eq!(server["zapier"], true);
    assert_eq!(server["target"], "");
    assert!(server["places"][0]["login"].is_null());
    assert!(
        !serde_json::to_string(&after)
            .unwrap()
            .contains("mcp.zapier.com")
    );
}

#[test]
fn two_machines_have_separate_scans_changes_and_undo() {
    let temp = tempfile::tempdir().unwrap();
    let make = |machine: &str| {
        let home = temp.path().canonicalize().unwrap().join(machine);
        fs::create_dir_all(home.join(".codex/skills/draft")).unwrap();
        fs::write(
            home.join(".codex/skills/draft/SKILL.md"),
            "---\nname: draft\ndescription: Write a draft\n---\nPRIVATE\n",
        )
        .unwrap();
        fs::write(home.join(".codex/config.toml"), "model = 'PRIVATE'\n").unwrap();
        fs::create_dir_all(home.join("work folder")).unwrap();
        Env::new(home, vec![])
    };
    let here = make("here");
    let there = make("there");
    let scan = json!({"op":"scan"});
    let repairs = json!({"op":"repairs"});
    let replies = call(
        &there,
        &[
            scan.clone(),
            json!({"op":"instructions", "folder":"~/work folder"}),
            json!({"op":"change","action":{"do":"switch","skill":"draft","agent":"codex","on":false},"stamp":null}),
            repairs.clone(),
            scan.clone(),
            repairs.clone(),
        ],
    );
    assert_eq!(replies[0]["Ok"]["home"], json!(there.home));
    assert_eq!(
        replies[1]["Ok"]["folder"],
        json!(there.home.join("work folder"))
    );
    let id = replies[2]["Ok"]["id"].as_str().unwrap();
    assert!(replies[3]["Err"].is_string());
    assert_eq!(
        replies[4]["Ok"]["scan"]["skills"][0]["cells"][0]["switch"]["state"],
        "off"
    );
    assert_eq!(replies[5]["Ok"]["history"][0]["id"], id);
    let other = call(&here, &[scan.clone(), repairs]);
    assert_eq!(
        other[0]["Ok"]["scan"]["skills"][0]["cells"][0]["switch"]["state"],
        "on"
    );
    assert_eq!(other[1]["Ok"]["history"], json!([]));
    let back = call(&there, &[json!({"op":"undo", "id":id}), scan]);
    assert_eq!(back[0]["Ok"]["undone"], true);
    assert_eq!(
        back[1]["Ok"]["scan"]["skills"][0]["cells"][0]["switch"]["state"],
        "on"
    );
    assert_eq!(
        fs::read(there.home.join(".codex/config.toml")).unwrap(),
        fs::read(here.home.join(".codex/config.toml")).unwrap()
    );
}

#[test]
fn an_older_app_asking_for_tokens_keeps_its_connection() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path(), vec![]);
    let replies = call(
        &env,
        &[
            json!({"op": "tokens", "refresh": true}),
            json!({"op": "ignored"}),
        ],
    );
    assert_eq!(replies[0], json!({"Ok": {"state": "missing"}}));
    assert!(replies[1].get("Ok").is_some());
}

#[test]
fn rejects_unframed_oversized_and_unknown_operations_without_echoing_input() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path(), vec![]);
    for message in ["{\"op\":\"scan\"}", "{\"op\":\"PRIVATE\"}\n"] {
        let mut out = Vec::new();
        let error = serve(&env, message.as_bytes(), &mut out).unwrap_err();
        assert_eq!(out, format!("{HELLO}\n").as_bytes());
        assert!(!format!("{error:?}").contains("PRIVATE"));
    }
    // Even an otherwise valid request must not allocate an unbounded frame.
    let oversized = std::io::repeat(b' ')
        .take(MAX_REQUEST)
        .chain(&b"{\"op\":\"scan\"}\n"[..]);
    let mut out = Vec::new();
    let error = serve(&env, BufReader::new(oversized), &mut out).unwrap_err();
    assert_eq!(error.to_string(), "invalid request frame");
    assert_eq!(out, format!("{HELLO}\n").as_bytes());
}

#[test]
fn ignored_problems_follow_the_machine_and_github_sync_stays_local() {
    let dir = tempfile::tempdir().unwrap();
    let home = |name: &str| {
        let path = dir.path().join(name);
        fs::create_dir(&path).unwrap();
        Env::new(path, vec![])
    };
    let here = home("here");
    let there = home("there");
    let ignored = json!([{"key":"draft","effect":"limits","agents":["codex"],"cells":[]}]);
    let read = json!({"op":"ignored"});
    let replies = call(
        &there,
        &[
            json!({"op":"scan"}),
            json!({"op":"save_ignored","all":ignored}),
            json!({"op":"cloud_connection"}),
            json!({"op":"connect_cloud","skills":true}),
            json!({"op":"shared_paths","repo":"team/rules"}),
            json!({"op":"shared_source","repo":"team/rules","path":"AGENTS.md"}),
            json!({"op":"shared_preview","draft":{"repo":"team/rules","base":"trunk","account":"me","path":"AGENTS.md","text":"x","version":"abc"}}),
            json!({"op":"shared_propose","draft":{"repo":"team/rules","base":"trunk","account":"me","path":"AGENTS.md","text":"x","version":"abc"},"stamp":"x"}),
            json!({"op":"disconnect_cloud"}),
            json!({"op":"cloud_versions"}),
            json!({"op":"restore_version","id":"unused"}),
            json!({"op":"preview_sync","keep":{}}),
            json!({"op":"sync_cloud","keep":{},"stamp":"unused"}),
            json!({"op":"repairs"}),
        ],
    );
    assert_eq!(replies[1], json!({"Ok":null}));
    for reply in &replies[2..replies.len() - 1] {
        assert_eq!(reply["Err"], "this works only on the machine itself");
    }
    assert!(replies.last().unwrap()["Ok"]["history"].is_array());
    assert_eq!(call(&there, std::slice::from_ref(&read))[0]["Ok"], ignored);
    assert_eq!(call(&here, &[read])[0]["Ok"], json!([]));

    let file = there
        .home
        .join(format!("{}/ignored.json", nikothine_core::DATA_DIR));
    fs::write(&file, "PRIVATE").unwrap();
    let broken = call(&there, &[json!({"op":"ignored"})]);
    assert!(broken[0]["Err"].as_str().unwrap().contains("damaged"));
    assert_eq!(fs::read_to_string(file).unwrap(), "PRIVATE");
}

#[test]
fn profiles_and_previews_belong_to_the_ssh_home_without_transmitting_settings() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let skill = env.home.join(".claude/skills/draft");
    fs::create_dir_all(&skill).unwrap();
    fs::write(
        skill.join("SKILL.md"),
        "---\nname: draft\ndescription: Write a draft\n---\nPRIVATE\n",
    )
    .unwrap();
    let file = env.home.join(".claude/settings.json");
    let original = r#"{"model":"PRIVATE","skillOverrides":{"draft":"off"}}"#;
    fs::write(&file, original).unwrap();
    let scan = json!({"op":"scan"});
    let profile = json!({"id":"","name":"Writing","about":"","skills":["draft"]});
    let mut turn =
        json!({"op":"preview_turn","profile":profile,"agents":["claude_code"],"turn":"on"});
    let replies = call(
        &env,
        &[
            scan.clone(),
            json!({"op":"save_profile","profile":profile}),
            json!({"op":"profiles"}),
            turn.clone(),
            json!({"op":"preview","action":{"do":"switch","agent":"claude_code","skill":"draft","on":true}}),
            json!({"op":"export_setup","ids":["writing"],"with_files":true,"preview":true}),
        ],
    );
    assert_eq!(replies[2]["Ok"][0]["id"], "writing");
    let plan = &replies[3]["Ok"]["plan"];
    assert_eq!(plan["edits"][0]["lines"], json!([]));
    assert_eq!(replies[4]["Ok"]["edits"][0]["lines"], json!([]));
    assert_eq!(replies[5]["Ok"]["text"], "");
    assert_eq!(fs::read_to_string(&file).unwrap(), original);
    turn["op"] = json!("turn_profile");
    turn["stamp"] = plan["stamp"].clone();
    let change = call(&env, &[turn, scan]);
    assert_eq!(
        change[1]["Ok"]["scan"]["skills"][0]["cells"][0]["switch"]["state"],
        "on"
    );
    let undo = json!({"op":"undo","id":change[0]["Ok"]["id"]});
    let after = call(
        &env,
        &[
            undo,
            json!({"op":"remove_profile","id":"writing"}),
            json!({"op":"profiles"}),
        ],
    );
    assert_eq!(after[0]["Ok"]["undone"], true);
    assert_eq!(after[2]["Ok"], json!([]));
    assert_eq!(fs::read_to_string(file).unwrap(), original);
}

#[test]
fn transfer_accepts_only_setup_fields_and_checks_embedded_files_first() {
    assert!(for_transfer(r#"{"credential":"PRIVATE"}"#).is_err());
    let setup = r#"{"nikothine":1,"credential":"PRIVATE","profiles":[]}"#;
    assert!(!for_transfer(setup).unwrap().contains("PRIVATE"));
    let setup = json!({"nikothine":1,"skills":{"draft":{"files":{
        "SKILL.md":"# Draft\nexample_secret = \"PRIVATE-99999999999999\""
    }}}});
    let refused = for_transfer(&setup.to_string()).unwrap_err();
    assert!(!refused.to_string().contains("PRIVATE"));
}

#[test]
fn ssh_keeps_mcp_arguments_and_urls_private_and_switches_by_registration_name() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let codex = env.home.join(".codex/config.toml");
    let grok = env.home.join(".grok/config.toml");
    let first = "[mcp_servers.docs]\nurl = 'https://example.org/PRIVATE'\n";
    let second = "[mcp_servers.manual]\nurl = 'https://example.org/PRIVATE'\n[mcp_servers.local]\ncommand = 'tool'\nargs = ['PRIVATE']\n";
    for (file, body) in [(&codex, first), (&grok, second)] {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, body).unwrap();
    }
    let scan = json!({"op":"scan"});
    let action = json!({"agent":"grok","path":grok,"name":"manual","enabled":false});
    let preview = call(
        &env,
        &[scan.clone(), json!({"op":"preview_server","action":action})],
    );
    let servers = preview[0]["Ok"]["scan"]["servers"].as_array().unwrap();
    assert_eq!(servers.len(), 2);
    assert!(
        servers
            .iter()
            .all(|s| s["target"] == "" && s["add"] == json!([]))
    );
    let stamp = preview[1]["Ok"]["stamp"].as_str().unwrap();
    assert_eq!(preview[1]["Ok"]["edits"][0]["lines"], json!([]));
    let after = call(
        &env,
        &[
            json!({"op":"change_server","action":action,"stamp":stamp}),
            scan,
        ],
    );
    let places = after[1]["Ok"]["scan"]["servers"][0]["places"]
        .as_array()
        .unwrap();
    assert_eq!(places.len(), 2);
    assert!(
        places
            .iter()
            .any(|p| p["name"] == "manual" && p["on"] == false)
    );
    assert!(
        places
            .iter()
            .any(|p| p["name"] == "docs" && p["on"] == true)
    );
    assert_eq!(fs::read_to_string(&codex).unwrap(), first);
    let id = &after[0]["Ok"]["id"];
    let undone = call(&env, &[json!({"op":"undo","id":id})]);
    assert_eq!(undone[0]["Ok"]["undone"], true);
    assert_eq!(fs::read_to_string(grok).unwrap(), second);
}

#[test]
fn damaged_settings_never_repeat_the_source_in_a_scan() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path(), vec![]);
    for (file, text) in [
        (".codex/config.toml", "PRIVATE = 1\nPRIVATE = 2"),
        (".config/opencode/opencode.jsonc", "{ 'token': PRIVATE }"),
    ] {
        let path = env.home.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    let replies = call(&env, &[json!({"op":"scan"})]);
    assert!(
        replies[0]["Ok"]["scan"]["problems"]
            .as_array()
            .unwrap()
            .len()
            >= 2
    );
}

#[test]
fn direct_copy_compares_the_whole_skill_and_personal_instructions_and_undoes_each() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().canonicalize().unwrap();
    let first = Env::new(home.join("first"), vec![]);
    let second = Env::new(home.join("second"), vec![]);
    for env in [&first, &second] {
        fs::create_dir_all(env.home.join(".codex/skills/draft")).unwrap();
        fs::write(
            env.home.join(".codex/skills/draft/SKILL.md"),
            "---\nname: draft\ndescription: Draft\n---\nIdentical\n",
        )
        .unwrap();
    }
    let inventory = json!({"op":"inventory"});
    for path in [".codex/skills/draft/notes.md", ".codex/AGENTS.md"] {
        fs::write(first.home.join(path), "New guidance").unwrap();
        fs::write(second.home.join(path), "Old guidance").unwrap();
        let kind = if path.ends_with("notes.md") {
            "skill"
        } else {
            "instruction"
        };
        let info = |env| {
            let result = call(env, std::slice::from_ref(&inventory));
            assert!(!result[0].to_string().contains("guidance"));
            result[0]["Ok"]["files"]
                .as_array()
                .unwrap()
                .iter()
                .find(|item| item["file"]["kind"] == kind)
                .unwrap()
                .clone()
        };
        let from = info(&first);
        let old = info(&second);
        assert_ne!(from["digest"], old["digest"]);
        let mut request = json!({"op":"share_file", "file":from["file"], "digest":from["digest"]});
        let text = call(&first, &[request.clone()])[0]["Ok"].clone();
        assert!(text.is_string());
        request["text"] = text;
        request["op"] = json!("preview_file");
        let preview = &call(&second, &[request.clone()])[0]["Ok"];
        assert!(preview["stamp"].is_string(), "{preview}");
        assert_eq!(info(&second), old);
        request["op"] = json!("receive_file");
        request["stamp"] = preview["stamp"].clone();
        fs::write(second.home.join(path), "Concurrent edit").unwrap();
        assert!(call(&second, &[request.clone()])[0]["Err"].is_string());
        fs::write(second.home.join(path), "Old guidance").unwrap();
        let receipt = &call(&second, &[request])[0]["Ok"];
        assert!(receipt["id"].is_string(), "{receipt}");
        assert_eq!(info(&second), from);
        assert_eq!(fs::read(second.home.join(path)).unwrap(), b"New guidance");
        let undo = json!({"op":"undo","id":receipt["id"]});
        assert_eq!(call(&second, &[undo])[0]["Ok"]["undone"], true);
        assert_eq!(info(&second), old);
        assert_eq!(fs::read(first.home.join(path)).unwrap(), b"New guidance");
    }
}

#[test]
fn selected_missing_items_are_reviewed_received_and_undone_as_one_change() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().canonicalize().unwrap();
    let first = Env::new(home.join("first"), vec![]);
    let second = Env::new(home.join("second"), vec![]);
    fs::create_dir_all(second.home.join(".codex")).unwrap();
    for name in ["draft", "stay"] {
        let dir = first.home.join(".codex/skills").join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: Draft\n---\nShort guide\n"),
        )
        .unwrap();
        fs::write(dir.join("notes.md"), "Folder notes").unwrap();
    }
    let instructions = ".codex/AGENTS.md";
    fs::write(first.home.join(instructions), "Personal guidance").unwrap();
    let inventory = json!({"op":"inventory"});
    let source = &call(&first, std::slice::from_ref(&inventory))[0]["Ok"];
    assert_eq!(source["batch_changes"], true);
    let files = &source["files"];
    let selection: Vec<_> = files
        .as_array()
        .unwrap()
        .iter()
        .filter(|f| f["file"]["name"] != "stay")
        .map(|f| json!({"file":f["file"], "digest":f["digest"]}))
        .collect();
    assert_eq!(selection.len(), 2);
    let request = json!({"op":"share_files","files": selection});
    let payload = call(&first, std::slice::from_ref(&request))[0]["Ok"].clone();
    assert_eq!(payload.as_array().unwrap().len(), 2);
    assert!(!payload.to_string().contains("stay"));
    let preview = json!({"op":"preview_missing","files":payload});
    let plan = &call(&second, std::slice::from_ref(&preview))[0]["Ok"];
    assert_eq!(plan["edits"].as_array().unwrap().len(), 2, "{plan}");
    assert!(
        plan.to_string().contains("Folder notes") && plan.to_string().contains("Personal guidance")
    );
    let apply = json!({"op":"receive_missing","files":payload,"stamp":plan["stamp"]});
    let mut changed = apply.clone();
    changed["files"][1]["text"] = json!("Changed after review");
    let mut partial = apply.clone();
    partial["files"].as_array_mut().unwrap().pop();
    let double = json!({"op":"preview_missing","files":[payload[0],payload[0].clone()]});
    let empty = json!({"op":"preview_missing","files":[]});
    for reply in call(&second, &[changed, partial, double, empty]) {
        assert!(reply["Err"].is_string(), "{reply}");
    }
    let dest = second.home.join(instructions);
    let state = || call(&second, std::slice::from_ref(&inventory))[0]["Ok"]["files"].clone();
    assert_eq!(state(), json!([]));
    // A new file appearing after the preview must never turn a batch into a replacement.
    fs::write(&dest, "Keep this").unwrap();
    assert!(
        call(&second, &[preview.clone(), apply.clone()])
            .iter()
            .all(|r| r["Err"].is_string())
    );
    assert_eq!(state().as_array().unwrap().len(), 1);
    assert_eq!(fs::read_to_string(&dest).unwrap(), "Keep this");
    fs::rename(&dest, home.join("saved")).unwrap();
    let receipt = &call(&second, &[apply])[0]["Ok"];
    assert_eq!(receipt["files"].as_array().unwrap().len(), 2, "{receipt}");
    assert!(!receipt.to_string().contains("guidance"));
    assert_eq!(fs::read_to_string(&dest).unwrap(), "Personal guidance");
    assert_eq!(state().as_array().unwrap().len(), 2);
    assert_eq!(
        call(&second, &[json!({"op":"undo","id":receipt["id"]})])[0]["Ok"]["undone"],
        true
    );
    assert_eq!(state(), json!([]));
    fs::write(first.home.join(".codex/skills/draft/notes.md"), "Edited").unwrap();
    assert!(call(&first, &[request])[0]["Err"].is_string());
}

#[test]
fn comparisons_never_export_settings_and_refuse_unsafe_or_changed_files() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir_all(env.home.join(".codex/skills/local")).unwrap();
    fs::write(
        env.home.join(".codex/skills/local/SKILL.md"),
        "api_key=PRIVATE",
    )
    .unwrap();
    fs::write(env.home.join(".codex/AGENTS.md"), "Read first").unwrap();
    fs::write(
        env.home.join(".codex/config.toml"),
        "[mcp_servers.private]\nurl='https://PRIVATE.invalid'\n",
    )
    .unwrap();
    let read = json!({"op":"inventory"});
    let data = &call(&env, &[read])[0]["Ok"];
    assert!(data["files"][0]["digest"].is_null());
    assert!(data["servers"][0]["public"].is_null());
    let item = &data["files"][1];
    assert!(item["digest"].is_string());
    fs::write(env.home.join(".codex/AGENTS.md"), "Changed").unwrap();
    for request in [
        json!({"op":"share_file","file":item["file"],"digest":item["digest"]}),
        json!({"op":"share_file","file":{"kind":"instruction","name":".codex/config.toml"},"digest":""}),
        json!({"op":"share_file","file":data["files"][0]["file"],"digest":""}),
        json!({"op":"preview_file","file":{"kind":"instruction","name":"../AGENTS.md"},"digest":item["digest"],"text":"Read first"}),
    ] {
        assert!(call(&env, &[request])[0]["Err"].is_string());
    }
    std::os::unix::fs::symlink(env.home.join(".codex"), env.home.join(".grok")).unwrap();
    let linked = json!({"op":"preview_file","file":{"kind":"instruction","name":".grok/AGENTS.md"},"digest":item["digest"],"text":"Read first"});
    assert!(call(&env, &[linked])[0]["Err"].is_string());
}

#[test]
fn comparison_registers_only_a_known_public_service_and_preserves_local_settings() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir(env.home.join(".codex")).unwrap();
    let path = env.home.join(".codex/config.toml");
    fs::write(&path, "model = 'PRIVATE'\n").unwrap();
    let preview = json!({"op":"preview_public","agent":"codex","service":"figma"});
    let stamp = call(&env, &[preview])[0]["Ok"]["stamp"].clone();
    let apply = json!({"op":"add_public","agent":"codex","service":"figma","stamp":stamp});
    let result = call(&env, &[apply, json!({"op":"inventory"})]);
    assert_eq!(result[1]["Ok"]["servers"][0]["public"], "figma");
    assert!(!result[1].to_string().contains("https://"));
    assert!(
        fs::read_to_string(&path)
            .unwrap()
            .contains("https://mcp.figma.com/mcp")
    );
    let undo = json!({"op":"undo","id":result[0]["Ok"]["id"]});
    assert_eq!(call(&env, &[undo])[0]["Ok"]["undone"], true);
    assert_eq!(fs::read_to_string(path).unwrap(), "model = 'PRIVATE'\n");
}

#[test]
fn a_reserved_or_linked_destination_is_never_a_new_personal_skill() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().canonicalize().unwrap();
    let from = Env::new(home.join("from"), vec![]);
    let target = Env::new(home.join("to"), vec![]);
    fs::create_dir_all(from.home.join(".codex/skills/example")).unwrap();
    fs::write(
        from.home.join(".codex/skills/example/SKILL.md"),
        "---\nname: example\ndescription: Test\n---\nHello\n",
    )
    .unwrap();
    fs::create_dir_all(target.home.join(".codex")).unwrap();
    let item = &call(&from, &[json!({"op":"inventory"})])[0]["Ok"]["files"][0];
    let mut request = json!({"op":"share_file","file":item["file"],"digest":item["digest"]});
    let text = call(&from, &[request.clone()])[0]["Ok"].clone();
    assert!(text.is_string());
    request["op"] = json!("preview_file");
    request["text"] = text;
    assert!(call(&target, &[request.clone()])[0]["Ok"]["stamp"].is_string());
    std::os::unix::fs::symlink(&from.home, target.home.join(".agents")).unwrap();
    assert!(call(&target, &[request.clone()])[0]["Err"].is_string());
    let reserved = Env::new(home.join("managed"), vec![]);
    fs::create_dir_all(reserved.home.join(".codex")).unwrap();
    let data = reserved.home.join(nikothine_core::DATA_DIR);
    fs::create_dir_all(&data).unwrap();
    fs::write(data.join("managed.json"), r#"{"skills": ["example"]}"#).unwrap();
    assert!(
        call(&reserved, &[request])[0]["Err"]
            .as_str()
            .unwrap()
            .contains("installer")
    );
    assert!(!reserved.home.join(".agents/skills/example").exists());
}

#[test]
fn inventory_exposes_supported_skill_switches_and_redacts_nonpublic_registrations() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir_all(env.home.join(".codex/skills/notes")).unwrap();
    fs::write(
        env.home.join(".codex/skills/notes/SKILL.md"),
        "---\nname: notes\ndescription: Example\n---\n",
    )
    .unwrap();
    let own = env.home.join(nikothine_core::DATA_DIR);
    fs::create_dir_all(&own).unwrap();
    fs::write(own.join("managed.json"), r#"{"marker": ".managed-by-kit"}"#).unwrap();
    fs::write(
        env.home.join(".codex/skills/notes/.managed-by-kit"),
        "PRIVATE",
    )
    .unwrap();
    fs::write(
        env.home.join(".codex/config.toml"),
        "[mcp_servers.figma]\nurl='https://mcp.figma.com/mcp?key=PRIVATE'\n",
    )
    .unwrap();
    let inventory = json!({"op":"inventory"});
    let op = json!({"op":"change","action":{"do":"switch","skill":"notes","agent":"codex","on":false},"stamp":null});
    let data = call(&env, &[inventory.clone(), op, inventory]);
    let before = &data[0]["Ok"]["files"][0];
    let after = &data[2]["Ok"]["files"][0];
    assert_eq!(before["switchable"], json!(["codex"]));
    assert_eq!(before["loaded"], json!(["codex"]));
    assert_eq!(after["loaded"], json!([]));
    assert!(before["digest"].is_null());
    assert!(before["main"].is_string());
    assert_eq!(before["main"], after["main"]);
    assert!(data[0]["Ok"]["servers"][0]["public"].is_null());
}

#[test]
fn plugin_batch_needs_a_matching_preview_and_can_be_undone() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let dir = env.home.join(".codex/plugins/cache/m/p/1");
    fs::create_dir_all(dir.join(".codex-plugin")).unwrap();
    fs::create_dir_all(dir.join("skills/s")).unwrap();
    fs::write(
        dir.join(".codex-plugin/plugin.json"),
        r#"{"skills":"./skills/"}"#,
    )
    .unwrap();
    fs::write(
        dir.join("skills/s/SKILL.md"),
        "---\nname: s\ndescription: For the mcp__my-notes__* tools\n---\n",
    )
    .unwrap();
    let path = env.home.join(".codex/config.toml");
    let original = "model = 'PRIVATE'\n[plugins.\"p@m\"]\nenabled = true\n[plugins.\"keep@m\"]\nenabled = true\n";
    fs::write(&path, original).unwrap();
    let before = call(
        &env,
        &[json!({"op":"scan"}), json!({"op":"preview_plugins"})],
    );
    assert_eq!(before[1]["Ok"]["edits"].as_array().unwrap().len(), 1);
    let stamp = &before[1]["Ok"]["stamp"];
    let disable = json!({"op":"disable_plugins","stamp":stamp});
    fs::write(&path, format!("{original}# changed\n")).unwrap();
    assert!(call(&env, std::slice::from_ref(&disable))[0]["Err"].is_string());
    fs::write(&path, original).unwrap();
    let after = call(&env, &[disable, json!({"op":"scan"})]);
    assert_eq!(
        after[1]["Ok"]["scan"]["skills"].as_array().unwrap().len(),
        0
    );
    assert!(
        fs::read_to_string(&path)
            .unwrap()
            .contains("[plugins.\"keep@m\"]\nenabled = true")
    );
    call(&env, &[json!({"op":"undo","id":after[0]["Ok"]["id"]})]);
    assert_eq!(fs::read_to_string(path).unwrap(), original);
}

#[test]
fn instruction_text_is_opt_in_and_bound_to_the_scanned_content() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir(env.home.join(".codex")).unwrap();
    let path = env.home.join(".codex/AGENTS.md");
    fs::write(&path, "fixture document").unwrap();
    let scan = json!({"op":"scan"});
    let before = call(
        &env,
        &[scan.clone(), json!({"op":"instructions","folder":null})],
    );
    assert!(
        !serde_json::to_string(&before)
            .unwrap()
            .contains("fixture document")
    );
    let digest = &before[1]["Ok"]["agents"][0]["files"][0]["digest"];
    let read = json!({"op":"instruction_text","folder":null,"path":path,"digest":digest});
    assert_eq!(
        call(&env, &[scan.clone(), read.clone()])[1]["Ok"],
        "fixture document"
    );
    fs::write(path, "changed document").unwrap();
    assert!(call(&env, &[scan, read])[1]["Err"].is_string());
}
