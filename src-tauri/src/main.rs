#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Bağlanan uygulamalar Mindfern'i penceresiz, yalnız iletişim için başlatır.
    if std::env::args().any(|arg| arg == "--mcp") {
        return mindfern_lib::mcp::serve();
    }
    // Yerel modelin başında bekleyen ara süreç.
    if std::env::args().any(|arg| arg == mindfern_lib::assistant::TEND) {
        return mindfern_lib::assistant::tend();
    }
    mindfern_lib::run()
}
