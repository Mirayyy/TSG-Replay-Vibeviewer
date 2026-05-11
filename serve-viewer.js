#!/usr/bin/env node

"use strict";

const http = require("http");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const url = require("url");

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 4173);
const ROOT_DIR = __dirname;
const VIEWER_DIR = path.join(ROOT_DIR, "viewer");
const RAW_DIR = path.join(ROOT_DIR, "raw");
const PARSED_DEBUG_PATH = path.join(ROOT_DIR, "parsed", "debug", "log.debug.json");
const REPLAY_PATH = path.join(ROOT_DIR, "normalized", "full", "log.normalized.json");
const MAX_BODY_BYTES = 64 * 1024 * 1024;

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
};

function main() {
  const server = http.createServer(handleRequest);
  server.listen(PORT, HOST, () => {
    console.log(`Viewer is available at http://${HOST}:${PORT}`);
  });
}

function handleRequest(request, response) {
  const parsedUrl = url.parse(request.url || "/");
  const pathname = parsedUrl.pathname || "/";

  if (pathname === "/" || pathname === "/index.html") {
    return sendFile(response, path.join(VIEWER_DIR, "index.html"));
  }

  if (pathname === "/app.js") {
    return sendFile(response, path.join(VIEWER_DIR, "app.js"));
  }

  if (pathname === "/styles.css") {
    return sendFile(response, path.join(VIEWER_DIR, "styles.css"));
  }

  if (pathname === "/data/replay.json") {
    return sendFile(response, REPLAY_PATH);
  }

  if (pathname === "/api/raw-files" && request.method === "GET") {
    return sendJson(response, 200, getRawFilesPayload());
  }

  if (pathname === "/api/upload-raw" && request.method === "POST") {
    return handleUploadRaw(request, response);
  }

  if (pathname === "/api/run-pipeline" && request.method === "POST") {
    return handleRunPipeline(request, response);
  }

  response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  response.end("Not found");
}

function getRawFilesPayload() {
  ensureDirectory(RAW_DIR);
  const files = fs
    .readdirSync(RAW_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, "en"));

  return {
    files,
    selectedFile: getCurrentRawFileSelection(files),
  };
}

function getCurrentRawFileSelection(files = null) {
  const available = Array.isArray(files) ? files : getRawFilesPayload().files;

  try {
    const debug = JSON.parse(fs.readFileSync(PARSED_DEBUG_PATH, "utf8"));
    const sourceFile = typeof debug.sourceFile === "string" ? debug.sourceFile : "";
    const relativeToRaw = path.relative(RAW_DIR, sourceFile);
    if (
      relativeToRaw &&
      !relativeToRaw.startsWith("..") &&
      !path.isAbsolute(relativeToRaw) &&
      available.includes(relativeToRaw)
    ) {
      return relativeToRaw;
    }
  } catch {
    // Ignore missing or invalid debug file and fall back to default selection.
  }

  if (available.includes("log.txt")) {
    return "log.txt";
  }

  return available[0] || null;
}

function handleUploadRaw(request, response) {
  readJsonBody(request, (error, payload) => {
    if (error) {
      return sendJson(response, 400, { error: error.message });
    }

    const rawName = sanitizeRawFilename(payload?.filename);
    if (!rawName) {
      return sendJson(response, 400, { error: "filename is required" });
    }

    const content = typeof payload?.content === "string" ? payload.content : null;
    if (content === null) {
      return sendJson(response, 400, { error: "content must be a string" });
    }

    ensureDirectory(RAW_DIR);
    const outputPath = path.join(RAW_DIR, rawName);
    fs.writeFile(outputPath, content, "utf8", (writeError) => {
      if (writeError) {
        return sendJson(response, 500, { error: writeError.message });
      }

      return sendJson(response, 200, {
        ok: true,
        file: rawName,
        rawFiles: getRawFilesPayload(),
      });
    });
  });
}

function handleRunPipeline(request, response) {
  readJsonBody(request, (error, payload) => {
    if (error) {
      return sendJson(response, 400, { error: error.message });
    }

    const rawName = sanitizeRawFilename(payload?.rawFile);
    if (!rawName) {
      return sendJson(response, 400, { error: "rawFile is required" });
    }

    const rawPath = path.join(RAW_DIR, rawName);
    if (!fs.existsSync(rawPath)) {
      return sendJson(response, 404, { error: `Raw file not found: ${rawName}` });
    }

    runPipelineForRaw(rawPath, rawName, (pipelineError, details) => {
      if (pipelineError) {
        return sendJson(response, 500, {
          error: pipelineError.message,
          details,
        });
      }

      return sendJson(response, 200, {
        ok: true,
        rawFile: rawName,
        details,
        rawFiles: getRawFilesPayload(),
      });
    });
  });
}

function runPipelineForRaw(rawPath, rawName, callback) {
  const nodePath = process.execPath;
  const parseScript = path.join(ROOT_DIR, "parse-replay.js");
  const normalizeScript = path.join(ROOT_DIR, "normalize-replay.js");

  execFile(
    nodePath,
    [parseScript, "--input", rawPath],
    { cwd: ROOT_DIR, maxBuffer: 16 * 1024 * 1024 },
    (parseError, parseStdout, parseStderr) => {
      if (parseError) {
        return callback(new Error(`parse-replay.js failed for ${rawName}`), {
          step: "parse",
          stdout: parseStdout,
          stderr: parseStderr,
        });
      }

      execFile(
        nodePath,
        [normalizeScript],
        { cwd: ROOT_DIR, maxBuffer: 16 * 1024 * 1024 },
        (normalizeError, normalizeStdout, normalizeStderr) => {
          if (normalizeError) {
            return callback(new Error(`normalize-replay.js failed for ${rawName}`), {
              step: "normalize",
              parseStdout,
              parseStderr,
              stdout: normalizeStdout,
              stderr: normalizeStderr,
            });
          }

          return callback(null, {
            step: "done",
            parseStdout,
            parseStderr,
            normalizeStdout,
            normalizeStderr,
          });
        },
      );
    },
  );
}

function sanitizeRawFilename(name) {
  if (typeof name !== "string") {
    return null;
  }

  const trimmed = name.trim();
  if (!trimmed) {
    return null;
  }

  const baseName = path.basename(trimmed);
  if (baseName === "." || baseName === "..") {
    return null;
  }

  return baseName;
}

function readJsonBody(request, callback) {
  let body = "";
  let totalBytes = 0;

  request.setEncoding("utf8");
  request.on("data", (chunk) => {
    totalBytes += Buffer.byteLength(chunk);
    if (totalBytes > MAX_BODY_BYTES) {
      callback(new Error("Request body is too large"));
      request.destroy();
      return;
    }
    body += chunk;
  });

  request.on("end", () => {
    if (!body.trim()) {
      callback(null, {});
      return;
    }

    try {
      callback(null, JSON.parse(body));
    } catch (error) {
      callback(new Error(`Invalid JSON body: ${error.message}`));
    }
  });

  request.on("error", (error) => callback(error));
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload, null, 2));
}

function ensureDirectory(directoryPath) {
  fs.mkdirSync(directoryPath, { recursive: true });
}

function sendFile(response, filePath) {
  fs.readFile(filePath, (error, buffer) => {
    if (error) {
      response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(`Failed to read ${filePath}: ${error.message}`);
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(buffer);
  });
}

main();
