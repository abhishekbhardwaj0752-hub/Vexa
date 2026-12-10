import {
  beginMediaPermissionSuspend,
  endMediaPermissionSuspend,
} from "./chatHistory";
import {
  getCachedGoogleAccessToken,
  setCachedGoogleAccessToken,
  signInWithGoogleForWorkspace,
} from "./firebase";
import type { GoogleDriveFileItem } from "./types";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";

export async function ensureGoogleDriveAccessToken(interactive = false): Promise<string> {
  const existing = getCachedGoogleAccessToken();
  if (existing) return existing;
  if (!interactive) {
    throw new Error("Google Drive authorization is required. Click Connect Google Drive.");
  }
  beginMediaPermissionSuspend();
  try {
    const token = await signInWithGoogleForWorkspace();
    if (!token) {
      throw new Error("Could not obtain Google Drive access token.");
    }
    return token;
  } finally {
    endMediaPermissionSuspend(700);
  }
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await ensureGoogleDriveAccessToken(false);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(url, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    setCachedGoogleAccessToken(null);
    throw new Error("Your Google Drive session expired. Reconnect Google Drive to continue.");
  }

  if (!response.ok) {
    let details = `Google Drive API error (${response.status})`;
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) {
        details = errJson.error.message;
      }
    } catch {
      // Keep status message
    }
    throw new Error(details);
  }

  return response;
}

export async function listGoogleDriveFiles(
  searchQuery = "",
  pageSize = 25
): Promise<GoogleDriveFileItem[]> {
  const cleanSearch = searchQuery.trim().replace(/'/g, "\\'");
  const qParts = ["trashed = false", "mimeType != 'application/vnd.google-apps.folder'"];
  if (cleanSearch) {
    qParts.push(`name contains '${cleanSearch}'`);
  }

  const params = new URLSearchParams({
    pageSize: String(Math.min(Math.max(pageSize, 1), 100)),
    q: qParts.join(" and "),
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink)",
  });

  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
  const data = (await res.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      mimeType?: string;
      size?: string | number;
      modifiedTime?: string;
      webViewLink?: string;
      iconLink?: string;
    }>;
  };

  return (data.files ?? []).map((f) => ({
    id: String(f.id || ""),
    name: String(f.name || "Untitled"),
    mimeType: String(f.mimeType || "application/octet-stream"),
    sizeBytes: Number(f.size || 0),
    modifiedTime: String(f.modifiedTime || new Date().toISOString()),
    webViewLink: typeof f.webViewLink === "string" ? f.webViewLink : undefined,
    iconLink: typeof f.iconLink === "string" ? f.iconLink : undefined,
  }));
}

export async function importGoogleDriveFileText(file: GoogleDriveFileItem): Promise<{
  fileName: string;
  relativePath: string;
  content: string;
  mimeType: string;
}> {
  let content = "";
  let fileName = file.name.replace(/[^\w.\- ]+/g, "_").trim() || `drive_${file.id.slice(0, 8)}.txt`;
  let mimeType = file.mimeType;

  if (file.mimeType === "application/vnd.google-apps.document") {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent("text/plain")}`
    );
    content = await res.text();
    if (!/\.(txt|md)$/i.test(fileName)) {
      fileName = `${fileName}.md`;
    }
    mimeType = "text/markdown";
  } else if (file.mimeType === "application/vnd.google-apps.spreadsheet") {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent("text/csv")}`
    );
    content = await res.text();
    if (!/\.csv$/i.test(fileName)) {
      fileName = `${fileName}.csv`;
    }
    mimeType = "text/csv";
  } else if (file.mimeType === "application/vnd.google-apps.presentation") {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent("text/plain")}`
    );
    content = await res.text();
    if (!/\.txt$/i.test(fileName)) {
      fileName = `${fileName}.txt`;
    }
    mimeType = "text/plain";
  } else {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`
    );
    content = await res.text();
    if (!/\.[a-z0-9]{1,8}$/i.test(fileName)) {
      fileName = `${fileName}.txt`;
    }
  }

  return {
    fileName,
    relativePath: `drive-imports/${fileName}`,
    content: content.slice(0, 480_000),
    mimeType,
  };
}

export async function uploadWorkspaceFileToGoogleDrive(params: {
  name: string;
  content: string;
  mimeType?: string;
  existingDriveFileId?: string;
}): Promise<GoogleDriveFileItem> {
  const mimeType = params.mimeType || "text/plain";
  const metadata = {
    name: params.name,
    mimeType,
  };

  const boundary = `jarvis_drive_${Date.now().toString(16)}`;
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const multipartBody =
    delimiter +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    JSON.stringify(metadata) +
    delimiter +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    params.content +
    closeDelimiter;

  const isUpdate = Boolean(params.existingDriveFileId);
  const endpoint = isUpdate
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(params.existingDriveFileId!)}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink`;

  const res = await driveFetch(endpoint, {
    method: isUpdate ? "PATCH" : "POST",
    headers: {
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  const f = (await res.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    size?: string | number;
    modifiedTime?: string;
    webViewLink?: string;
  };

  return {
    id: String(f.id || ""),
    name: String(f.name || params.name),
    mimeType: String(f.mimeType || mimeType),
    sizeBytes: Number(f.size || new Blob([params.content]).size),
    modifiedTime: String(f.modifiedTime || new Date().toISOString()),
    webViewLink: typeof f.webViewLink === "string" ? f.webViewLink : undefined,
  };
}

export async function deleteGoogleDriveFile(driveFileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}`, {
    method: "DELETE",
  });
}
