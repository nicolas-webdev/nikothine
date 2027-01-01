//! Reads which skills each coding agent on this Mac loads. Only `repair`
//! writes to an agent's folder, and only when asked. A switch that turns one
//! skill on or off needs no preview, because one more click takes it back.

mod agents;
pub mod app_data;
pub mod ask;
pub mod audit;
pub mod cloud;
pub mod compare;
mod env;
pub mod gateway;
mod hash;
mod installer;
pub mod instructions;
pub mod intent;
pub mod machine;
mod manifest;
mod mcp;
mod model;
mod origin;
mod process;
pub mod profiles;
pub mod repair;
mod rules;
mod scan;
mod store;
pub mod usage;
pub mod verify;

/// What messages call the computer nikothine runs on.
pub const THIS_MACHINE: &str = if cfg!(target_os = "macos") {
    "this Mac"
} else {
    "this machine"
};

pub use env::Env;
pub use mcp::{
    AddServer, ConnectorAccess, NewServer, PublicServer, Server, ServerFrom, ServerPlace,
    ServerTarget,
};
pub use model::*;
pub use scan::scan;
pub use store::{DATA_DIR, TRASH_DIR};
