//! Only a native folder choice grants access. A webview can send preferences
//! and the stamp of the preview, never a file name or instruction text.
use nikothine_core::Env;
use nikothine_core::repair::projects::{Preferences, Project};
use nikothine_core::repair::{Preview, Receipt};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use super::{Answer, Machines};

pub(super) struct Choice {
    project: Project,
    reviewed: Option<String>,
}

async fn local<T: Send + 'static>(
    work: impl FnOnce(&Env) -> anyhow::Result<T> + Send + 'static,
) -> Answer<T> {
    tokio::task::spawn_blocking(move || Env::current().and_then(|env| work(&env)))
        .await
        .map_err(|_| "Could not open the project.")?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn choose_project(
    app: AppHandle,
    machines: State<'_, Machines>,
    session: u32,
) -> Answer<Option<Project>> {
    let mut selected = machines.selected.lock().await;
    selected.local_only(session)?;
    selected.project = None;
    let project = local(move |env| {
        let Some(choice) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let path = choice
            .into_path()
            .map_err(|_| anyhow::anyhow!("Choose a local folder."))?;
        Project::select(env, &path).map(Some)
    })
    .await?;
    selected.project = project.clone().map(|project| Choice {
        project,
        reviewed: None,
    });
    Ok(project)
}

#[tauri::command]
pub async fn preview_project(
    machines: State<'_, Machines>,
    session: u32,
    wanted: Preferences,
) -> Answer<Preview> {
    let mut selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let choice = selected.project.as_mut().ok_or("Choose a project first.")?;
    choice.reviewed = None;
    let project = choice.project.clone();
    let preview = local(move |env| project.preview(env, wanted)).await?;
    choice.reviewed = Some(preview.stamp.clone());
    Ok(preview)
}

#[tauri::command]
pub async fn apply_project(
    machines: State<'_, Machines>,
    session: u32,
    wanted: Preferences,
    stamp: String,
) -> Answer<Receipt> {
    let mut selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let Choice { project, reviewed } = selected.project.take().ok_or("Choose a project first.")?;
    if reviewed.as_ref() != Some(&stamp) {
        return Err("Review these project instructions first.".into());
    }
    local(move |env| project.apply(env, wanted, &stamp)).await
}
