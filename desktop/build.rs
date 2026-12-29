fn main() {
    println!("cargo:rerun-if-changed=shapes.ico");
    if std::env::var("CARGO_CFG_WINDOWS").is_ok() {
        let mut r = winresource::WindowsResource::new();
        r.set_icon("shapes.ico").set("ProductName", "Shapes").set("FileDescription", "Shapes");
        r.compile().expect("resource");
    }
}
