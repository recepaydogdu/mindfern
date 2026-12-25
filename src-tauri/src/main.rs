#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Eklentinin başında bekleyen ara süreç. Komutun kendi seçenekleri aşağıdakilere benzeyebilir.
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == mindfern_lib::plugs::TEND)
    {
        return mindfern_lib::plugs::tend();
    }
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
