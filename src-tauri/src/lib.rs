#[cfg(any(
    target_os = "android",
    target_os = "windows",
    target_os = "linux",
    target_os = "macos"
))]
use tauri::Manager;
#[cfg(target_os = "windows")]
mod tts;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "android")]
use tauri::State;

#[cfg(target_os = "android")]
const MAX_LOCAL_BOOK_BYTES: usize = 250 * 1024 * 1024;
#[cfg(target_os = "android")]
struct AndroidLocalLibrary(tauri::plugin::PluginHandle<tauri::Wry>);
#[cfg(target_os = "android")]
struct AndroidGooglePlayBilling(tauri::plugin::PluginHandle<tauri::Wry>);
#[cfg(target_os = "android")]
struct NativeBookFiles(std::path::PathBuf);

#[cfg(target_os = "android")]
async fn google_play_call<T: serde::de::DeserializeOwned>(
    command: &'static str,
    args: serde_json::Value,
    billing: State<'_, AndroidGooglePlayBilling>,
) -> Result<T, String> {
    billing.0.run_mobile_plugin_async(command, args).await.map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn google_play_initialize(billing: State<'_, AndroidGooglePlayBilling>) -> Result<serde_json::Value, String> {
    google_play_call("initialize", serde_json::json!({}), billing).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn google_play_query_subscriptions(billing: State<'_, AndroidGooglePlayBilling>) -> Result<serde_json::Value, String> {
    google_play_call("querySubscriptions", serde_json::json!({}), billing).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn google_play_query_purchases(billing: State<'_, AndroidGooglePlayBilling>) -> Result<serde_json::Value, String> {
    google_play_call("queryPurchases", serde_json::json!({}), billing).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn google_play_restore_purchases(billing: State<'_, AndroidGooglePlayBilling>) -> Result<serde_json::Value, String> {
    google_play_call("restorePurchases", serde_json::json!({}), billing).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn google_play_purchase(
    base_plan_id: String,
    obfuscated_account_id: String,
    old_purchase_token: Option<String>,
    billing: State<'_, AndroidGooglePlayBilling>,
) -> Result<serde_json::Value, String> {
    google_play_call("purchase", serde_json::json!({
        "basePlanId": base_plan_id,
        "obfuscatedAccountId": obfuscated_account_id,
        "oldPurchaseToken": old_purchase_token,
    }), billing).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn google_play_manage_subscription(billing: State<'_, AndroidGooglePlayBilling>) -> Result<serde_json::Value, String> {
    google_play_call("manageSubscription", serde_json::json!({}), billing).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_list_books(
    auth: State<'_, AndroidLocalLibrary>,
) -> Result<serde_json::Value, String> {
    auth.0
        .run_mobile_plugin_async("nativeListBooks", ())
        .await
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_save_book(
    record: serde_json::Value,
    auth: State<'_, AndroidLocalLibrary>,
) -> Result<(), String> {
    auth.0
        .run_mobile_plugin_async::<serde_json::Value>(
            "nativeSaveBook",
            serde_json::json!({"record": record.to_string()}),
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_delete_book(
    id: String,
    auth: State<'_, AndroidLocalLibrary>,
) -> Result<(), String> {
    auth.0
        .run_mobile_plugin_async::<serde_json::Value>(
            "nativeDeleteBook",
            serde_json::json!({"id": id}),
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_tts_voices(
    native: State<'_, AndroidLocalLibrary>,
) -> Result<serde_json::Value, String> {
    native
        .0
        .run_mobile_plugin_async("nativeTtsVoices", ())
        .await
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_tts_speak(
    text: String,
    voice_uri: String,
    language: String,
    rate: f32,
    pitch: f32,
    native: State<'_, AndroidLocalLibrary>,
) -> Result<serde_json::Value, String> {
    if text.trim().is_empty() || text.chars().count() > 4_000 {
        return Err("TTS_INVALID_TEXT".into());
    }
    if !(0.5..=2.0).contains(&rate) || !(0.5..=2.0).contains(&pitch) {
        return Err("TTS_INVALID_RATE".into());
    }
    native
        .0
        .run_mobile_plugin_async(
            "nativeTtsSpeak",
            serde_json::json!({
                "text": text,
                "voiceUri": voice_uri,
                "language": language,
                "rate": rate
                ,"pitch": pitch
            }),
        )
        .await
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
async fn native_tts_control(
    command: &'static str,
    native: State<'_, AndroidLocalLibrary>,
) -> Result<(), String> {
    native
        .0
        .run_mobile_plugin_async::<serde_json::Value>(command, ())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_tts_pause(native: State<'_, AndroidLocalLibrary>) -> Result<(), String> {
    native_tts_control("nativeTtsPause", native).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_tts_resume(native: State<'_, AndroidLocalLibrary>) -> Result<(), String> {
    native_tts_control("nativeTtsResume", native).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn native_tts_stop(native: State<'_, AndroidLocalLibrary>) -> Result<(), String> {
    native_tts_control("nativeTtsStop", native).await
}

#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn system_font_families() -> Vec<String> {
    use std::collections::BTreeSet;
    let mut families = BTreeSet::new();
    for key in [
        r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
        r"HKCU\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
    ] {
        let Ok(output) = std::process::Command::new("reg.exe")
            .args(["query", key])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output()
        else {
            continue;
        };
        if !output.status.success() {
            continue;
        }
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let Some((name, _)) = line
                .split_once("REG_SZ")
                .or_else(|| line.split_once("REG_EXPAND_SZ"))
            else {
                continue;
            };
            let family = name.trim().split('(').next().unwrap_or("").trim();
            if !family.is_empty()
                && family.len() <= 90
                && family
                    .chars()
                    .all(|c| c.is_alphanumeric() || " .-".contains(c))
            {
                families.insert(family.to_owned());
            }
        }
    }
    families.into_iter().collect()
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn set_prevent_screen_blanking(enabled: bool) -> Result<(), String> {
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED,
    };

    let state = if enabled {
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    let previous = unsafe { SetThreadExecutionState(state) };
    if previous.0 == 0 {
        Err(std::io::Error::last_os_error().to_string())
    } else {
        Ok(())
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn set_launch_on_startup(enabled: bool) -> Result<(), String> {
    const STARTUP_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const STARTUP_VALUE: &str = "Autumn Reader";

    if enabled {
        let executable = std::env::current_exe().map_err(|error| error.to_string())?;
        let command = format!("\"{}\"", executable.to_string_lossy());
        let status = std::process::Command::new("reg.exe")
            .args([
                "add",
                STARTUP_KEY,
                "/v",
                STARTUP_VALUE,
                "/t",
                "REG_SZ",
                "/d",
                &command,
                "/f",
            ])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .status()
            .map_err(|error| error.to_string())?;
        return status
            .success()
            .then_some(())
            .ok_or_else(|| "Windows could not add Autumn Reader to startup".to_string());
    }

    let exists = std::process::Command::new("reg.exe")
        .args(["query", STARTUP_KEY, "/v", STARTUP_VALUE])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .status()
        .map_err(|error| error.to_string())?
        .success();
    if !exists {
        return Ok(());
    }
    let status = std::process::Command::new("reg.exe")
        .args(["delete", STARTUP_KEY, "/v", STARTUP_VALUE, "/f"])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .status()
        .map_err(|error| error.to_string())?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| "Windows could not remove Autumn Reader from startup".to_string())
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn set_tray_enabled(enabled: bool, app: tauri::AppHandle) -> Result<(), String> {
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    if let Some(tray) = app.tray_by_id("main-tray") {
        return tray.set_visible(enabled).map_err(|error| error.to_string());
    }
    if !enabled {
        return Ok(());
    }

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Autumn Reader")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                if let Some(window) = tray.app_handle().get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .build(&app)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "android")))]
#[tauri::command]
fn system_font_families() -> Vec<String> {
    Vec::new()
}

fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Windows portable builds do not go through an installer, so they must
    // register the custom OAuth callback scheme at runtime as well.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        use tauri_plugin_deep_link::DeepLinkExt;
        app.deep_link().register_all()?;
    }
    #[cfg(target_os = "android")]
    app.manage(NativeBookFiles(
        app.path()
            .app_data_dir()?
            .join("files/drive-library/objects"),
    ));
    #[cfg(target_os = "windows")]
    app.manage(tts::TtsManager::new(
        app.path().app_data_dir()?.join("tts-models"),
    )?);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    #[cfg(target_os = "windows")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        restart_app,
        system_font_families,
        set_prevent_screen_blanking,
        set_launch_on_startup,
        set_tray_enabled,
        exit_app,
        tts::local_tts_runtime_status,
        tts::local_tts_installed,
        tts::local_tts_download,
        tts::local_tts_cancel_download,
        tts::local_tts_import,
        tts::local_tts_inspect_import,
        tts::local_tts_imported_voices,
        tts::local_tts_remove,
        tts::local_tts_remove_voice,
        tts::local_tts_synthesize,
        tts::local_tts_cancel_synthesis,
        tts::local_tts_log_event
    ]);
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    let builder =
        builder.invoke_handler(tauri::generate_handler![restart_app, system_font_families]);
    #[cfg(target_os = "android")]
    let builder = builder
        .invoke_handler(tauri::generate_handler![
            restart_app,
            google_play_initialize,
            google_play_query_subscriptions,
            google_play_query_purchases,
            google_play_restore_purchases,
            google_play_purchase,
            google_play_manage_subscription,
            native_list_books,
            native_save_book,
            native_delete_book,
            native_tts_voices,
            native_tts_speak,
            native_tts_pause,
            native_tts_resume,
            native_tts_stop,
            // Native Android TTS is provided by LocalLibraryPlugin.
            // Neural runtimes are not part of the Android base package.
        ])
        .register_asynchronous_uri_scheme_protocol("book-file", |context, request, responder| {
            let root = context.app_handle().state::<NativeBookFiles>().0.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let decoded =
                    percent_encoding::percent_decode_str(request.uri().path()).decode_utf8_lossy();
                let path = decoded.trim_start_matches('/');
                let parts: Vec<_> = path.split('/').collect();
                let valid = parts.len() == 3
                    && parts[..2].iter().all(|part| {
                        !part.is_empty()
                            && part.len() <= 80
                            && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                    })
                    && matches!(parts[2], "data.bin" | "cover.bin");
                let file = root.join(path);
                let bounded = valid
                    && std::fs::metadata(&file)
                        .is_ok_and(|m| m.is_file() && m.len() <= MAX_LOCAL_BOOK_BYTES as u64);
                let bytes = if bounded {
                    std::fs::read(file).ok()
                } else {
                    None
                };
                let response = match bytes {
                    Some(bytes) if bytes.len() <= MAX_LOCAL_BOOK_BYTES => {
                        let mime = if bytes.starts_with(b"\x89PNG") {
                            "image/png"
                        } else if bytes.starts_with(b"\xff\xd8\xff") {
                            "image/jpeg"
                        } else {
                            "application/octet-stream"
                        };
                        tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", mime)
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap()
                    }
                    _ => tauri::http::Response::builder()
                        .status(404)
                        .body(Vec::new())
                        .unwrap(),
                };
                responder.respond(response);
            });
        })
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("local-library")
                .setup(|app, api| {
                    let handle = api
                        .register_android_plugin("app.autumnreader.reader", "LocalLibraryPlugin")?;
                    app.manage(AndroidLocalLibrary(handle));
                    Ok(())
                })
                .build(),
        )
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("google-play-billing")
                .setup(|app, api| {
                    let handle = api.register_android_plugin(
                        "app.autumnreader.reader",
                        "GooglePlayBillingPlugin",
                    )?;
                    app.manage(AndroidGooglePlayBilling(handle));
                    Ok(())
                })
                .build(),
        );
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(setup_app)
        .run(tauri::generate_context!())
        .expect("Could not start Autumn Reader");
}
