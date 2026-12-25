#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Bağlanan uygulamalar Mindfern'i penceresiz, yalnız iletişim için başlatır.
    if std::env::args().any(|arg| arg == "--mcp") {
        return mindfern_lib::mcp::serve();
    }
    mindfern_lib::run()
}
