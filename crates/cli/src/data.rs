use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::Subcommand;
use nikothine_core::{Env, app_data};

#[derive(Subcommand)]
pub enum Command {
    /// Show where the app keeps its data and how many entries it holds
    Show,
    /// Write the app's data to a backup file
    Export {
        /// A new file. Without this it goes to the terminal
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Take the app's data from a backup
    ///
    /// Adds entries that this machine does not have. Without --apply this only shows what would change.
    Import {
        file: PathBuf,
        /// Make the data exactly like the backup. The previous data is kept beside it
        #[arg(long)]
        replace: bool,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the result as JSON
        #[arg(long)]
        json: bool,
    },
}

pub fn run(env: &Env, command: Command) -> anyhow::Result<ExitCode> {
    let place = env.short(&app_data::path(env));
    match command {
        Command::Show => match app_data::read(env)? {
            Some(entries) => println!("{place}: {}", entries_text(entries.len())),
            None => {
                println!("{place} does not exist yet. Open the nikothine app once to create it")
            }
        },
        Command::Export { output } => {
            let (text, count) = app_data::export(env)?;
            match output {
                Some(output) => {
                    app_data::export_to(&output, &text)?;
                    println!("Wrote {} to {}", entries_text(count), output.display());
                }
                None => std::io::stdout().write_all(text.as_bytes())?,
            }
        }
        Command::Import {
            file,
            replace,
            apply,
            json,
        } => {
            let done = app_data::import(env, &file, replace, apply)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&done)?);
                return Ok(ExitCode::SUCCESS);
            }
            let differ = if replace { "Replace" } else { "Keep yours" };
            for (label, keys) in [
                ("Add", &done.added),
                (differ, &done.differ),
                ("Remove", &done.removed),
            ] {
                for key in keys {
                    // Keys come from a file, so control characters stay escaped.
                    let key: String = key.chars().filter(|c| !c.is_control()).collect();
                    println!("{label}: {key}");
                }
            }
            println!("Already the same: {}", done.same);
            if !replace && !done.differ.is_empty() {
                println!("--replace takes the backup's values instead");
            }
            let changes = !done.added.is_empty()
                || !done.removed.is_empty()
                || (replace && !done.differ.is_empty());
            if let Some(backup) = &done.backup {
                println!("Previous data is in {}", env.short(backup));
            }
            if changes && apply {
                println!("Updated {place}");
            } else if changes {
                println!("Nothing changed. Add --apply to import");
            }
        }
    }
    Ok(ExitCode::SUCCESS)
}

fn entries_text(count: usize) -> String {
    match count {
        1 => "1 entry".into(),
        _ => format!("{count} entries"),
    }
}
