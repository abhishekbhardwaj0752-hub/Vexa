import argparse
import os
import sys
import zipfile
import requests


API_BASE = "https://api.github.com"
API_VERSION = "2022-11-28"
APK_MIME_TYPE = "application/vnd.android.package-archive"


def validate_apk_file(apk_path: str) -> tuple[bool, str]:
    """Verify that apk_path is a real compiled Android APK, not HTML/text or a source zip."""
    if not apk_path or not os.path.isfile(apk_path):
        return False, f"File not found: '{apk_path}'."

    if not zipfile.is_zipfile(apk_path):
        with open(apk_path, "r", encoding="utf-8", errors="ignore") as f:
            snippet = f.read(200).strip().replace("\n", " ")
        return (
            False,
            f"INVALID APK: Not a ZIP/APK archive (looks like text/HTML). First 200 chars: {snippet}",
        )

    with zipfile.ZipFile(apk_path, "r") as zf:
        names = zf.namelist()
        has_manifest = "AndroidManifest.xml" in names
        has_dex = any(name.endswith(".dex") for name in names)
        if not has_manifest or not has_dex:
            return (
                False,
                "INCOMPLETE APK: Missing compiled Android bytecode (.dex) or root AndroidManifest.xml.",
            )

        # Compiled APK AndroidManifest.xml is Android binary XML (magic 0x00080003), not plain text XML
        manifest_header = zf.read("AndroidManifest.xml")[:4]
        if manifest_header.startswith(b"<?xm") or manifest_header.startswith(b"<man"):
            return (
                False,
                "UNCOMPILED ARCHIVE: AndroidManifest.xml is plain-text source XML, not a compiled APK.",
            )

    return True, "VALID APK structure found (compiled AndroidManifest.xml + .dex bytecode)."


def build_headers(token: str, content_type: str | None = None) -> dict[str, str]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


def get_or_create_release(
    token: str,
    repo_owner: str,
    repo_name: str,
    tag_name: str,
    release_name: str,
    body: str,
) -> dict:
    headers = build_headers(token)
    create_url = f"{API_BASE}/repos/{repo_owner}/{repo_name}/releases"
    payload = {
        "tag_name": tag_name,
        "name": release_name,
        "body": body,
        "draft": False,
        "prerelease": False,
    }

    resp = requests.post(create_url, headers=headers, json=payload, timeout=30)
    if resp.status_code == 201:
        print(f"Release '{tag_name}' created successfully.")
        return resp.json()

    if resp.status_code == 422:
        tag_url = f"{API_BASE}/repos/{repo_owner}/{repo_name}/releases/tags/{tag_name}"
        existing = requests.get(tag_url, headers=headers, timeout=30)
        if existing.status_code == 200:
            print(f"Release '{tag_name}' already exists; uploading asset to it.")
            return existing.json()

    print(f"Failed to create release (HTTP {resp.status_code}): {resp.text}")
    sys.exit(1)


def delete_existing_asset_if_present(
    token: str, repo_owner: str, repo_name: str, release: dict, filename: str
) -> None:
    for asset in release.get("assets", []):
        if asset.get("name") == filename and asset.get("id"):
            asset_url = f"{API_BASE}/repos/{repo_owner}/{repo_name}/releases/assets/{asset['id']}"
            del_resp = requests.delete(asset_url, headers=build_headers(token), timeout=30)
            if del_resp.status_code == 204:
                print(f"Replaced previous '{filename}' asset.")
            break


def upload_apk(
    token: str,
    repo_owner: str,
    repo_name: str,
    release: dict,
    apk_path: str,
) -> str:
    apk_filename = os.path.basename(apk_path)
    delete_existing_asset_if_present(token, repo_owner, repo_name, release, apk_filename)

    upload_url = release["upload_url"].split("{", 1)[0]
    headers = build_headers(token, content_type=APK_MIME_TYPE)

    with open(apk_path, "rb") as apk_file:
        upload_resp = requests.post(
            upload_url,
            headers=headers,
            params={"name": apk_filename},
            data=apk_file,
            timeout=300,
        )

    if upload_resp.status_code != 201:
        print(f"Failed to upload APK (HTTP {upload_resp.status_code}): {upload_resp.text}")
        sys.exit(1)

    return upload_resp.json()["browser_download_url"]


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Validate and publish a compiled Android .apk to GitHub Releases."
    )
    parser.add_argument("--owner", default=os.environ.get("REPO_OWNER", ""))
    parser.add_argument("--repo", default=os.environ.get("REPO_NAME", ""))
    parser.add_argument("--tag", default=os.environ.get("TAG_NAME", "v1.0.0"))
    parser.add_argument("--name", default=os.environ.get("RELEASE_NAME", "VEXA App v1.0.0"))
    parser.add_argument("--apk", default=os.environ.get("APK_FILE_PATH", ""))
    parser.add_argument("--notes", default="Official APK release for VEXA.")
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Only check whether the .apk file is a valid compiled Android package.",
    )
    args = parser.parse_args()

    valid, message = validate_apk_file(args.apk)
    print(message)
    if not valid:
        sys.exit(1)
    if args.validate_only:
        return

    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        print("Error: Set the GITHUB_TOKEN environment variable (needs repo/contents:write scope).")
        sys.exit(1)
    if not args.owner or not args.repo:
        print("Error: Provide --owner and --repo (or set REPO_OWNER and REPO_NAME).")
        sys.exit(1)

    release = get_or_create_release(
        token=token,
        repo_owner=args.owner,
        repo_name=args.repo,
        tag_name=args.tag,
        release_name=args.name,
        body=args.notes,
    )
    download_url = upload_apk(
        token=token,
        repo_owner=args.owner,
        repo_name=args.repo,
        release=release,
        apk_path=args.apk,
    )
    print("APK uploaded successfully!")
    print(f"Direct Download Link: {download_url}")


if __name__ == "__main__":
    main()
