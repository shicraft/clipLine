fn main() {
    let attrs = tauri_build::Attributes::new().windows_attributes(
        tauri_build::WindowsAttributes::new().window_icon_path("../assets/icon.ico"),
    );
    tauri_build::try_build(attrs).expect("failed to run tauri-build");
}
