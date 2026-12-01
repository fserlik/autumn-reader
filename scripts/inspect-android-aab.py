from pathlib import Path
from zipfile import ZipFile
import sys

artifact = Path(sys.argv[1]).resolve()
repo_root = Path(__file__).resolve().parents[1]
min_version_code = 5010
expected_package = None
for argument in sys.argv[2:]:
    if argument.startswith("--min-version-code="):
        min_version_code = int(argument.split("=", 1)[1])
    elif argument.startswith("--expected-package="):
        expected_package = argument.split("=", 1)[1]
    else:
        raise SystemExit(f"Unsupported AAB inspection option: {argument.split('=')[0]}")


def manifest_version_code(xml: bytes) -> int | None:
    def fields(data: bytes) -> list[tuple[int, int, bytes | int]]:
        result: list[tuple[int, int, bytes | int]] = []
        position = 0

        def varint() -> int:
            nonlocal position
            value = shift = 0
            while position < len(data):
                byte = data[position]
                position += 1
                value |= (byte & 0x7F) << shift
                if byte < 0x80:
                    return value
                shift += 7
            raise ValueError("truncated protobuf value")

        while position < len(data):
            key = varint()
            number, wire_type = key >> 3, key & 7
            if wire_type == 0:
                value: bytes | int = varint()
            elif wire_type == 2:
                length = varint()
                value = data[position:position + length]
                if len(value) != length:
                    raise ValueError("truncated protobuf field")
                position += length
            elif wire_type == 1:
                value = data[position:position + 8]
                position += 8
            elif wire_type == 5:
                value = data[position:position + 4]
                position += 4
            else:
                raise ValueError("unsupported protobuf wire type")
            result.append((number, wire_type, value))
        return result

    document = fields(xml)
    root = next((value for number, wire, value in document if number == 1 and wire == 2), None)
    if not isinstance(root, bytes):
        return None
    root_fields = fields(root)
    element_name = next((value for number, wire, value in root_fields if number == 3 and wire == 2), None)
    if element_name != b"manifest":
        return None
    for number, wire, attribute in root_fields:
        if number != 4 or wire != 2 or not isinstance(attribute, bytes):
            continue
        attribute_fields = fields(attribute)
        name = next((value for field, kind, value in attribute_fields if field == 2 and kind == 2), None)
        value = next((value for field, kind, value in attribute_fields if field == 3 and kind == 2), None)
        namespace = next((value for field, kind, value in attribute_fields if field == 1 and kind == 2), None)
        if namespace == b"http://schemas.android.com/apk/res/android" and name == b"versionCode":
            try:
                return int(value.decode("ascii")) if isinstance(value, bytes) else None
            except (ValueError, AttributeError):
                return None
    return None


with ZipFile(artifact) as bundle:
    names = bundle.namelist()
    manifest_name = "base/manifest/AndroidManifest.xml"
    if manifest_name not in names:
        raise SystemExit("base module manifest missing")
    contents = {name: bundle.read(name) for name in names if name.startswith("base/")}
    all_bytes = b"\n".join(contents.values()).lower()
    manifest = contents[manifest_name]
    version_code = manifest_version_code(manifest)
    checks = {
        "package marker": (expected_package.encode() in manifest if expected_package else b"app.autumnreader.reader" in manifest),
        "billing permission marker": b"com.android.vending.BILLING" in manifest,
        f"versionCode >= {min_version_code}": version_code is not None and version_code >= min_version_code,
        "no private key material": b"-----begin private key-----" not in all_bytes,
        "no RSA private key material": b"-----begin rsa private key-----" not in all_bytes,
        "no service role key name": b"supabase_service_role_key" not in all_bytes,
        "no Supabase secret key": b"sb_secret_" not in all_bytes,
        "no Staging Play test hook": not any(marker in all_bytes for marker in (
            b"vite_staging_play_sync_test_hook", b"gate_armed", b"client_request_withheld",
        )),
        "no neural TTS runtimes": not any(any(term in name.lower() for term in ("sherpa", "piper", "kokoro", "onnxruntime")) for name in names),
    }
    dex = b"\n".join(value for name, value in contents.items() if name.endswith(".dex"))
    checks["native Android TTS reference"] = b"android/speech/tts/TextToSpeech" in dex or b"android.speech.tts.TextToSpeech" in dex
    native_libs = b"\n".join(value for name, value in contents.items() if name.endswith(".so"))
    checks["Google Play Billing bridge included"] = b"google_play_query_subscriptions" in native_libs or b"google_play_query_subscriptions" in dex
    for label, success in checks.items():
        print(f"{label}: {'PASS' if success else 'FAIL'}")
    if version_code is not None:
        print(f"versionCode={version_code}")
    if not all(checks.values()):
        raise SystemExit("AAB validation failed")
