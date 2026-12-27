#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    use mindfern_lib::{assistant, mcp, plugs, words};
    match words::asked() {
        words::Job::TendPlug => plugs::tend(),
        words::Job::TendModel => assistant::tend(),
        words::Job::Serve => mcp::serve(),
        _ => mindfern_lib::run(),
    }
}
