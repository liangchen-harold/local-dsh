use std::{env, path::PathBuf};

fn required_path(name: &str) -> PathBuf {
    let value = env::var(name).unwrap_or_else(|_| {
        panic!("{name} is required; use `make dev`, `make build`, or `make check`")
    });
    let path = PathBuf::from(value);
    path.canonicalize()
        .unwrap_or_else(|error| panic!("cannot resolve {name} at {}: {error}", path.display()))
}

fn main() {
    let archive = required_path("DSH_RUNTIME_ARCHIVE_PATH");
    let manifest = required_path("DSH_RUNTIME_MANIFEST_PATH");
    let catalog = required_path("DSH_MODEL_CATALOG_PATH");
    let build_version = env::var("LOCAL_DSH_BUILD_VERSION")
        .expect("LOCAL_DSH_BUILD_VERSION is required; use make dev, make build, or make check");

    println!("cargo:rerun-if-changed={}", archive.display());
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rerun-if-changed={}", catalog.display());
    println!("cargo:rerun-if-env-changed=LOCAL_DSH_BUILD_VERSION");
    println!(
        "cargo:rustc-env=DSH_RUNTIME_ARCHIVE_PATH={}",
        archive.display()
    );
    println!(
        "cargo:rustc-env=DSH_RUNTIME_MANIFEST_PATH={}",
        manifest.display()
    );
    println!(
        "cargo:rustc-env=DSH_MODEL_CATALOG_PATH={}",
        catalog.display()
    );
    println!("cargo:rustc-env=LOCAL_DSH_BUILD_VERSION={build_version}");

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "dsh_status",
            "restart_dsh",
            "recover_failed_plugin",
            "startup_locale",
            "open_external_url",
            "record_client_error",
        ]),
    ))
    .expect("build Tauri application permissions")
}
