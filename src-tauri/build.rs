fn main() {
    tauri_build::build();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        // The import libraries are linked, but their DLLs are optional runtime
        // files installed under AppData. Delay loading keeps Native TTS and app
        // startup independent of those files; UNLOAD lets the app reclaim them.
        println!("cargo:rustc-link-lib=delayimp");
        println!("cargo:rustc-link-arg=/DELAYLOAD:sherpa-onnx-c-api.dll");
        println!("cargo:rustc-link-arg=/DELAY:UNLOAD");
    }
}
