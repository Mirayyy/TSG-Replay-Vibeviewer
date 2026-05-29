#!/usr/bin/env node

"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_INPUT = path.join("raw", "log.txt");
const DEFAULT_PREFIX = "log";
const DEFAULT_STATE_CHUNK_SIZE = 250;
const DEFAULT_FULL_DIR = path.join("parsed", "full");
const DEFAULT_DEBUG_DIR = path.join("parsed", "debug");

function main() {
  const options = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(process.cwd(), options.inputPath);
  const fullDir = path.resolve(process.cwd(), options.fullDir);
  const debugDir = path.resolve(process.cwd(), options.debugDir);
  const prefix = options.prefix;

  ensureDirectory(fullDir);
  ensureDirectory(debugDir);

  const debug = {
    sourceFile: inputPath,
    fullDir,
    debugDir,
    prefix,
    chunkSize: options.chunkSize,
    parse: {
      mode: "raw",
      attempts: [],
    },
    warnings: [],
    validation: [],
    stats: {},
    outputs: [],
    success: false,
  };

  let rawText = "";
  try {
    rawText = fs.readFileSync(inputPath, "utf8");
  } catch (error) {
    debug.parse.attempts.push({
      mode: "read",
      ok: false,
      error: error.message,
    });
    writeJson(path.join(debugDir, `${prefix}.debug.json`), debug);
    throw error;
  }

  let parsedRoot;
  try {
    parsedRoot = parseReplayText(rawText, debug);
  } catch (error) {
    debug.success = false;
    debug.parse.error = error.message;
    const debugPath = path.join(debugDir, `${prefix}.debug.json`);
    writeJson(debugPath, debug);
    throw new Error(`Failed to parse replay log. Debug written to ${debugPath}`);
  }

  const normalized = normalizeReplay(parsedRoot, debug);
  const fullOutputPath = writeFullOutput(normalized, fullDir, prefix);
  const outputPaths = writeDebugViews(normalized, debug, debugDir, prefix, options);
  debug.outputs = outputPaths;
  debug.success = true;

  const debugPath = path.join(debugDir, `${prefix}.debug.json`);
  writeJson(debugPath, debug);

  console.log(
    JSON.stringify(
      {
        success: true,
        sourceFile: inputPath,
        outputs: [fullOutputPath, ...outputPaths, debugPath],
      },
      null,
      2,
    ),
  );
}

function parseArgs(argv) {
  const options = {
    inputPath: DEFAULT_INPUT,
    fullDir: DEFAULT_FULL_DIR,
    debugDir: DEFAULT_DEBUG_DIR,
    prefix: DEFAULT_PREFIX,
    chunkSize: DEFAULT_STATE_CHUNK_SIZE,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--input" && argv[index + 1]) {
      options.inputPath = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--out-dir" && argv[index + 1]) {
      options.fullDir = argv[index + 1];
      options.debugDir = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--full-dir" && argv[index + 1]) {
      options.fullDir = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--debug-dir" && argv[index + 1]) {
      options.debugDir = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--prefix" && argv[index + 1]) {
      options.prefix = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--chunk-size" && argv[index + 1]) {
      const chunkSize = Number(argv[index + 1]);
      if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
        throw new Error(`Invalid --chunk-size value: ${argv[index + 1]}`);
      }
      options.chunkSize = chunkSize;
      index += 1;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }
  }

  return options;
}

function printHelp() {
  const help = [
    "Usage: node parse-replay.js [options]",
    "",
    "Options:",
    "  --input <file>        Source replay log file. Default: raw/log.txt",
    "  --out-dir <dir>       Legacy alias that writes full and debug into one directory",
    "  --full-dir <dir>      Parsed output directory. Default: parsed/full",
    "  --debug-dir <dir>     Parsed debug directory. Default: parsed/debug",
    "  --prefix <name>       Output filename prefix. Default: log",
    "  --chunk-size <n>      Number of frames per state chunk. Default: 250",
    "  --help, -h            Show this help",
  ];

  console.log(help.join("\n"));
}

function parseReplayText(rawText, debug) {
  const attempts = debug.parse.attempts;

  try {
    const data = JSON.parse(rawText);
    attempts.push({ mode: "raw", ok: true });
    debug.parse.mode = "raw";
    return data;
  } catch (rawError) {
    attempts.push({
      mode: "raw",
      ok: false,
      error: rawError.message,
    });
  }

  const sanitized = sanitizeReplayText(rawText, debug);

  try {
    const data = JSON.parse(sanitized);
    attempts.push({ mode: "sanitized", ok: true });
    debug.parse.mode = "sanitized";
    return data;
  } catch (sanitizedError) {
    attempts.push({
      mode: "sanitized",
      ok: false,
      error: sanitizedError.message,
    });
    throw sanitizedError;
  }
}

function sanitizeReplayText(input, debug) {
  let output = input;

  output = output.replace(/^\uFEFF/, "");
  output = output.replace(/\u0000/g, "");
  output = output.replace(/\b-?1\.#(?:IND|INF)\b/gi, "null");
  output = output.replace(/\bNaN\b/g, "null");
  output = output.replace(/,\s*([\]}])/g, "$1");

  if (output !== input) {
    debug.warnings.push("Input required sanitization before JSON.parse.");
  }

  return output.trim();
}

function normalizeReplay(root, debug) {
  if (!Array.isArray(root)) {
    throw new Error("Top-level replay value must be an array.");
  }

  if (root.length === 0) {
    throw new Error("Replay array is empty.");
  }

  const headerRaw = root[0];
  if (!Array.isArray(headerRaw)) {
    throw new Error("Replay header must be an array.");
  }

  const header = normalizeHeader(headerRaw, debug);
  const framesRaw = root.slice(1);
  const formatHints = detectReplayFormat(framesRaw);
  const frames = [];
  const initFrames = [];
  const mainFrames = [];

  let totalEvents = 0;
  let totalStates = 0;

  framesRaw.forEach((frameRaw, frameOffset) => {
    const frameIndex = frameOffset;

    if (!Array.isArray(frameRaw) || frameRaw.length < 2) {
      debug.validation.push({
        level: "warning",
        frameIndex,
        message: "Skipped malformed frame: expected array with at least two elements.",
      });
      return;
    }

    const timeSec = asNumber(frameRaw[0]);
    const eventsRaw = Array.isArray(frameRaw[1]) ? frameRaw[1] : [];
    const statesRaw = frameRaw.slice(2);

    if (!Array.isArray(frameRaw[1])) {
      debug.validation.push({
        level: "warning",
        frameIndex,
        message: "Frame events value is not an array. Treated as empty.",
      });
    }

    const normalizedEvents = eventsRaw
      .map((eventRaw, eventIndex) =>
        normalizeEvent(eventRaw, frameIndex, eventIndex, timeSec, formatHints, debug),
      )
      .filter(Boolean);

    const normalizedStates = statesRaw
      .map((stateRaw, stateIndex) =>
        normalizeState(stateRaw, frameIndex, stateIndex, debug),
      )
      .filter(Boolean);

    totalEvents += normalizedEvents.length;
    totalStates += normalizedStates.length;

    const initEvents = normalizedEvents.filter((event) => isParsedDebugInitEvent(frameIndex, event));
    const mainEvents = frameIndex >= 1 ? normalizedEvents : [];

    const normalizedFrame = {
      frameIndex,
      timeSec,
      events: normalizedEvents,
      states: normalizedStates,
    };

    frames.push(normalizedFrame);

    if (initEvents.length > 0) {
      initFrames.push({
        frameIndex,
        timeSec,
        events: initEvents,
      });
    }

    if (mainEvents.length > 0) {
      mainFrames.push({
        frameIndex,
        timeSec,
        events: mainEvents,
      });
    }
  });

  const firstFrame = frames[0] || null;
  const lastFrame = frames[frames.length - 1] || null;

  debug.stats = {
    formatHints,
    frameCount: frames.length,
    eventCount: totalEvents,
    initEventCount: initFrames.reduce((sum, frame) => sum + frame.events.length, 0),
    mainEventCount: mainFrames.reduce((sum, frame) => sum + frame.events.length, 0),
    stateCount: totalStates,
    initialMarkerCount: header.initialMarkers.length,
    firstFrameTimeSec: firstFrame ? firstFrame.timeSec : null,
    lastFrameTimeSec: lastFrame ? lastFrame.timeSec : null,
  };

  return {
    header,
    frames,
    initFrames,
    mainFrames,
  };
}

function normalizeHeader(headerRaw, debug) {
  const gameTimeRaw = Array.isArray(headerRaw[3]) ? headerRaw[3] : [];
  const initialMarkersRaw = Array.isArray(headerRaw[5]) ? headerRaw[5] : [];

  if (!Array.isArray(headerRaw[3])) {
    debug.validation.push({
      level: "warning",
      message: "Header gameTime is not an array. Using an empty gameTime object.",
    });
  }

  if (!Array.isArray(headerRaw[5])) {
    debug.validation.push({
      level: "warning",
      message: "Header initialMarkers is not an array. Using an empty marker list.",
    });
  }

  return {
    mapName: headerRaw[0] ?? null,
    missionName: headerRaw[1] ?? null,
    replayTimestamp: headerRaw[2] ?? null,
    gameTime: {
      year: gameTimeRaw[0] ?? null,
      month: gameTimeRaw[1] ?? null,
      day: gameTimeRaw[2] ?? null,
      hour: gameTimeRaw[3] ?? null,
      minute: gameTimeRaw[4] ?? null,
    },
    loggerVersion: headerRaw[4] ?? null,
    initialMarkers: initialMarkersRaw
      .map((markerRaw, markerIndex) => normalizeMarker(markerRaw, markerIndex, debug))
      .filter(Boolean),
  };
}

function detectReplayFormat(framesRaw) {
  const hints = {
    vehicleRegistrationSchema: "legacy",
    combatEventSchema: "unknown",
  };

  let sawLegacyKillEvent = false;
  let sawExpandedKillEvent = false;
  let sawExpandedVehicleRegistration = false;

  for (const frameRaw of framesRaw) {
    if (!Array.isArray(frameRaw) || !Array.isArray(frameRaw[1])) {
      continue;
    }

    for (const eventRaw of frameRaw[1]) {
      if (!Array.isArray(eventRaw) || eventRaw.length === 0) {
        continue;
      }

      const eventId = asNumber(eventRaw[0]);
      if (eventId === 2 && eventRaw.length >= 6) {
        sawExpandedVehicleRegistration = true;
      } else if (eventId === 4) {
        if (eventRaw.length >= 8) {
          sawExpandedKillEvent = true;
        } else if (eventRaw.length >= 7) {
          sawLegacyKillEvent = true;
        }
      }
    }
  }

  if (sawExpandedVehicleRegistration) {
    hints.vehicleRegistrationSchema = "expanded";
  }

  if (sawExpandedKillEvent) {
    hints.combatEventSchema = "expanded";
  } else if (sawLegacyKillEvent) {
    hints.combatEventSchema = "legacy";
  } else if (sawExpandedVehicleRegistration) {
    hints.combatEventSchema = "expanded";
  }

  return hints;
}

function looksLikeWeaponClassname(value) {
  if (typeof value !== "string") {
    return false;
  }

  const lower = value.trim().toLowerCase();
  if (!lower) {
    return false;
  }

  return (
    lower.includes("_weap_") ||
    lower.startsWith("arifle_") ||
    lower.startsWith("srifle_") ||
    lower.startsWith("smg_") ||
    lower.startsWith("lmg_") ||
    lower.startsWith("mmg_") ||
    lower.startsWith("hgun_") ||
    lower.startsWith("launch_") ||
    lower.includes("cannon") ||
    lower.includes("turret")
  );
}

function looksLikeMagazineClassname(value) {
  if (typeof value !== "string") {
    return false;
  }

  const lower = value.trim().toLowerCase();
  if (!lower) {
    return false;
  }

  return (
    lower.includes("rnd") ||
    lower.includes("mag") ||
    lower.includes("belt") ||
    lower.includes("shell") ||
    lower.includes("rocket") ||
    lower.includes("missile") ||
    lower.includes("grenade")
  );
}

function shouldUseExpandedHitSchema(eventRaw, formatHints) {
  if (formatHints.combatEventSchema === "expanded") {
    return true;
  }

  if (formatHints.combatEventSchema === "legacy") {
    return false;
  }

  const candidate = eventRaw[5];
  return looksLikeWeaponClassname(candidate) && !looksLikeMagazineClassname(candidate);
}

function normalizeEvent(eventRaw, frameIndex, eventIndex, timeSec, formatHints, debug) {
  if (!Array.isArray(eventRaw) || eventRaw.length === 0) {
    debug.validation.push({
      level: "warning",
      frameIndex,
      eventIndex,
      message: "Skipped malformed event: expected a non-empty array.",
    });
    return null;
  }

  const eventId = asNumber(eventRaw[0]);
  const base = { eventId };

  switch (eventId) {
    case 0:
      return {
        ...base,
        message: eventRaw[1] ?? null,
      };
    case 1:
      return {
        ...base,
        entityId: eventRaw[1] ?? null,
        initialName: eventRaw[2] ?? null,
        unitClassname: eventRaw[3] ?? null,
        sideId: eventRaw[4] ?? null,
        displayType: eventRaw[5] ?? null,
        group: eventRaw[6] ?? null,
        slot: eventRaw[7] ?? null,
        owner: eventRaw[8] ?? null,
      };
    case 2:
      if (formatHints.vehicleRegistrationSchema === "expanded" && eventRaw.length >= 6) {
        return {
          ...base,
          entityId: eventRaw[1] ?? null,
          vehicleName: eventRaw[2] ?? null,
          vehicleClassname: eventRaw[3] ?? null,
          displayType: eventRaw[4] ?? null,
          owner: eventRaw[5] ?? null,
        };
      }
      return {
        ...base,
        entityId: eventRaw[1] ?? null,
        vehicleName: null,
        vehicleClassname: eventRaw[2] ?? null,
        displayType: eventRaw[3] ?? null,
        owner: eventRaw[4] ?? null,
      };
    case 3:
      return {
        ...base,
        entityId: eventRaw[1] ?? null,
        oldName: eventRaw[2] ?? null,
        newName: eventRaw[3] ?? null,
        steamId64: eventRaw[4] ?? null,
      };
    case 4:
      if (formatHints.combatEventSchema === "expanded" && eventRaw.length >= 8) {
        return {
          ...base,
          eventTime: asNumber(eventRaw[1]),
          killerId: eventRaw[2] ?? null,
          victimId: eventRaw[3] ?? null,
          weapon: eventRaw[4] ?? null,
          weaponClassname: eventRaw[5] ?? null,
          ammoClass: eventRaw[6] ?? null,
          magazine: null,
          distance: asNumber(eventRaw[7]),
        };
      }
      return {
        ...base,
        eventTime: asNumber(eventRaw[1]),
        killerId: eventRaw[2] ?? null,
        victimId: eventRaw[3] ?? null,
        weapon: eventRaw[4] ?? null,
        weaponClassname: null,
        ammoClass: null,
        magazine: eventRaw[5] ?? null,
        distance: asNumber(eventRaw[6]),
      };
    case 5:
      if (eventRaw.length >= 11 && shouldUseExpandedHitSchema(eventRaw, formatHints)) {
        return {
          ...base,
          eventTime: asNumber(eventRaw[1]),
          sourceId: eventRaw[2] ?? null,
          targetId: eventRaw[3] ?? null,
          weapon: eventRaw[4] ?? null,
          weaponClassname: eventRaw[5] ?? null,
          magazine: null,
          distance: asNumber(eventRaw[6]),
          value: asNumber(eventRaw[7]),
          isUnconscious: eventRaw[8] ?? null,
          damageSource: eventRaw[9] ?? null,
          resolvedSourceId: eventRaw[10] ?? null,
        };
      }
      return {
        ...base,
        eventTime: asNumber(eventRaw[1]),
        sourceId: eventRaw[2] ?? null,
        targetId: eventRaw[3] ?? null,
        weapon: eventRaw[4] ?? null,
        weaponClassname: null,
        magazine: eventRaw[5] ?? null,
        distance: asNumber(eventRaw[6]),
        value: asNumber(eventRaw[7]),
        isUnconscious: eventRaw[8] ?? null,
        damageSource: eventRaw[9] ?? null,
        resolvedSourceId: eventRaw[10] ?? null,
      };
    case 6:
      return {
        ...base,
        reserved: Array.isArray(eventRaw[1]) ? eventRaw[1] : [],
        marker: normalizeMarker(eventRaw[2], eventIndex, debug),
      };
    case 7:
      return {
        ...base,
        eventTime: asNumber(eventRaw[1]),
        sourceId: eventRaw[2] ?? null,
        targetId: eventRaw[3] ?? null,
        action: eventRaw[4] ?? null,
        value: asNumber(eventRaw[5]),
        isUnconscious: eventRaw[6] ?? null,
        isPlayer: eventRaw[7] ?? null,
      };
    default:
      return {
        ...base,
        values: eventRaw.slice(1),
      };
  }
}

function normalizeState(stateRaw, frameIndex, stateIndex, debug) {
  if (!Array.isArray(stateRaw) || stateRaw.length < 5) {
    debug.validation.push({
      level: "warning",
      frameIndex,
      stateIndex,
      message: "Skipped malformed state: expected at least five values.",
    });
    return null;
  }

  return {
    entityId: stateRaw[0] ?? null,
    x: asNumber(stateRaw[1]),
    y: asNumber(stateRaw[2]),
    z: asNumber(stateRaw[3]),
    dir: asNumber(stateRaw[4]),
    stateValue: stateRaw.length > 5 ? asNumber(stateRaw[5]) : null,
    linkedEntityId: stateRaw.length > 6 ? stateRaw[6] ?? null : null,
  };
}

function normalizeMarker(markerRaw, markerIndex, debug) {
  if (!Array.isArray(markerRaw) || markerRaw.length < 10) {
    debug.validation.push({
      level: "warning",
      markerIndex,
      message: "Skipped malformed marker: expected ten values.",
    });
    return null;
  }

  const positionRaw = Array.isArray(markerRaw[5]) ? markerRaw[5] : [];
  const sizeRaw = Array.isArray(markerRaw[6]) ? markerRaw[6] : [];

  return {
    markerId: markerRaw[0] ?? null,
    shape: markerRaw[1] ?? null,
    icon: markerRaw[2] ?? null,
    brush: markerRaw[3] ?? null,
    color: markerRaw[4] ?? null,
    position: {
      x: asNumber(positionRaw[0]),
      y: asNumber(positionRaw[1]),
      z: asNumber(positionRaw[2]),
    },
    size: {
      x: asNumber(sizeRaw[0]),
      y: asNumber(sizeRaw[1]),
    },
    dir: asNumber(markerRaw[7]),
    text: markerRaw[8] ?? null,
    alpha: asNumber(markerRaw[9]),
  };
}

function isInitEvent(event) {
  return (
    event.eventId === 0 ||
    event.eventId === 1 ||
    event.eventId === 2 ||
    event.eventId === 3
  );
}

function isParsedDebugInitEvent(frameIndex, event) {
  return frameIndex === 0 && isInitEvent(event);
}

function writeFullOutput(normalized, outputDir, prefix) {
  const parsed = {
    header: normalized.header,
    frames: normalized.frames,
  };
  return writeJson(path.join(outputDir, `${prefix}.parsed.json`), parsed);
}

function writeDebugViews(normalized, debug, outputDir, prefix, options) {
  const meta = buildMeta(normalized, debug, options);
  const markers = {
    headerMarkers: normalized.header.initialMarkers,
  };
  const init = {
    frames: filterParsedFrames(normalized.frames, (frame, event) => {
      return isParsedDebugInitEvent(frame.frameIndex, event);
    }),
  };
  const main = {
    frames: filterParsedFrames(normalized.frames, (frame) => frame.frameIndex >= 1),
  };
  const outputs = [];

  outputs.push(writeJson(path.join(outputDir, `${prefix}.meta.json`), meta));
  outputs.push(writeJson(path.join(outputDir, `${prefix}.markers.json`), markers));
  outputs.push(writeJson(path.join(outputDir, `${prefix}.init.json`), init));
  outputs.push(writeJson(path.join(outputDir, `${prefix}.main.json`), main));

  const stateChunks = buildStateChunks(normalized.frames, options.chunkSize);
  stateChunks.forEach((chunk) => {
    const filename = `${prefix}.state.${chunk.startLabel}-${chunk.endLabel}.json`;
    outputs.push(writeJson(path.join(outputDir, filename), chunk.payload));
  });

  debug.stats.stateChunkCount = stateChunks.length;
  return outputs;
}

function filterParsedFrames(frames, predicate) {
  const filtered = [];

  for (const frame of frames) {
    const events = Array.isArray(frame.events) ? frame.events.filter((event) => predicate(frame, event)) : [];
    if (events.length === 0) {
      continue;
    }

    filtered.push({
      frameIndex: frame.frameIndex,
      timeSec: frame.timeSec,
      events,
    });
  }

  return filtered;
}

function buildMeta(normalized, debug, options) {
  const frameCount = normalized.frames.length;
  const firstFrame = normalized.frames[0] || null;
  const lastFrame = normalized.frames[frameCount - 1] || null;

  return {
    sourceFile: path.basename(debug.sourceFile),
    parseMode: debug.parse.mode,
    mapName: normalized.header.mapName,
    missionName: normalized.header.missionName,
    replayTimestamp: normalized.header.replayTimestamp,
    gameTime: normalized.header.gameTime,
    loggerVersion: normalized.header.loggerVersion,
    counts: {
      frames: frameCount,
      initEvents: debug.stats.initEventCount,
      mainEvents: debug.stats.mainEventCount,
      markers: normalized.header.initialMarkers.length,
      totalStates: debug.stats.stateCount,
      stateChunkSize: options.chunkSize,
      stateChunks: Math.ceil(frameCount / options.chunkSize),
    },
    timeline: {
      firstFrameIndex: firstFrame ? firstFrame.frameIndex : null,
      firstFrameTimeSec: firstFrame ? firstFrame.timeSec : null,
      lastFrameIndex: lastFrame ? lastFrame.frameIndex : null,
      lastFrameTimeSec: lastFrame ? lastFrame.timeSec : null,
    },
  };
}

function buildStateChunks(frames, chunkSize) {
  const width = Math.max(4, String(Math.max(0, frames.length - 1)).length);
  const chunks = [];

  for (let index = 0; index < frames.length; index += chunkSize) {
    const chunkFrames = frames.slice(index, index + chunkSize).map((frame) => ({
      frameIndex: frame.frameIndex,
      timeSec: frame.timeSec,
      states: frame.states,
    }));

    if (chunkFrames.length === 0) {
      continue;
    }

    const startIndex = chunkFrames[0].frameIndex;
    const endIndex = chunkFrames[chunkFrames.length - 1].frameIndex;

    chunks.push({
      startLabel: padNumber(startIndex, width),
      endLabel: padNumber(endIndex, width),
      payload: {
        frameRange: {
          start: startIndex,
          end: endIndex,
        },
        frames: chunkFrames,
      },
    });
  }

  return chunks;
}

function asNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }

  return value ?? null;
}

function padNumber(value, width) {
  return String(value).padStart(width, "0");
}

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return filePath;
}

main();
