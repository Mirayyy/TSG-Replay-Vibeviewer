#!/usr/bin/env node

"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_INPUT = path.join("parsed", "full", "log.parsed.json");
const DEFAULT_FULL_DIR = path.join("normalized", "full");
const DEFAULT_DEBUG_DIR = path.join("normalized", "debug");
const DEFAULT_OUTPUT_NAME = "log.normalized.json";
const DEFAULT_DEBUG_OUTPUT_NAME = "log.normalized.debug.json";
const DEFAULT_DEBUG_PREFIX = "log";
const DEFAULT_STATE_CHUNK_SIZE = 250;
const SCHEMA_VERSION = "normalized.v1";

function main() {
  const options = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(process.cwd(), options.inputPath);
  const fullDir = path.resolve(process.cwd(), options.fullDir);
  const debugDir = path.resolve(process.cwd(), options.debugDir);
  const outputPath = path.resolve(fullDir, options.outputName);
  const debugPath = path.resolve(debugDir, options.debugName);

  ensureDirectory(fullDir);
  ensureDirectory(debugDir);

  const debug = {
    sourceFile: inputPath,
    fullDir,
    debugDir,
    outputFile: outputPath,
    schemaVersion: SCHEMA_VERSION,
    revision: options.revision,
    chunkSize: options.chunkSize,
    warnings: [],
    validation: [],
    heuristics: [
      "Disconnect is inferred from eventId=3 with an empty steamId64.",
      "A disconnect that returns the entity to a plain bot name without the player's nickname closes the unitSession as disconnected_unowned.",
      "Reconnect on the same entity reuses the current unitSession.",
      "Reconnect on a different entity closes the previous unitSession and opens a new one.",
      "Death closes an active unitSession when a frame state resolves to lifeState=dead.",
      "Posthumous effects after killer death inherit the latest death-closed unitSession for that entity.",
      "Events are attributed from the active unitSession at the moment the frame event is processed.",
      "Vehicle/static weapon kills without direct player attribution can be inferred from a crew snapshot plus nearby crew combat activity, but remain anomalous and not stats-countable.",
    ],
    stats: {},
    outputs: [],
    success: false,
  };

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  } catch (error) {
    debug.validation.push({
      level: "error",
      message: `Failed to read or parse input JSON: ${error.message}`,
    });
    writeJson(debugPath, debug);
    throw error;
  }

  const normalized = buildNormalizedReplay(parsed, options.revision, debug);
  writeJson(outputPath, normalized);
  debug.outputs = writeDebugViews(normalized, debugDir, options);

  debug.stats = buildDebugStats(normalized);
  debug.success = true;
  writeJson(debugPath, debug);

  console.log(
    JSON.stringify(
      {
        success: true,
        input: inputPath,
        output: outputPath,
        debug: debugPath,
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
    outputName: DEFAULT_OUTPUT_NAME,
    debugName: DEFAULT_DEBUG_OUTPUT_NAME,
    debugPrefix: DEFAULT_DEBUG_PREFIX,
    chunkSize: DEFAULT_STATE_CHUNK_SIZE,
    revision: 1,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--input" && argv[index + 1]) {
      options.inputPath = argv[++index];
      continue;
    }

    if (arg === "--output" && argv[index + 1]) {
      const explicitPath = argv[++index];
      options.fullDir = path.dirname(explicitPath);
      options.outputName = path.basename(explicitPath);
      continue;
    }

    if (arg === "--debug" && argv[index + 1]) {
      const explicitPath = argv[++index];
      options.debugDir = path.dirname(explicitPath);
      options.debugName = path.basename(explicitPath);
      continue;
    }

    if (arg === "--full-dir" && argv[index + 1]) {
      options.fullDir = argv[++index];
      continue;
    }

    if (arg === "--debug-dir" && argv[index + 1]) {
      options.debugDir = argv[++index];
      continue;
    }

    if (arg === "--debug-prefix" && argv[index + 1]) {
      options.debugPrefix = argv[++index];
      continue;
    }

    if (arg === "--chunk-size" && argv[index + 1]) {
      const chunkSize = Number(argv[++index]);
      if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
        throw new Error(`Invalid --chunk-size value: ${argv[index]}`);
      }
      options.chunkSize = chunkSize;
      continue;
    }

    if (arg === "--revision" && argv[index + 1]) {
      const revision = Number(argv[++index]);
      if (!Number.isInteger(revision) || revision <= 0) {
        throw new Error(`Invalid --revision value: ${argv[index]}`);
      }
      options.revision = revision;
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
  console.log(
    [
      "Usage: node normalize-replay.js [options]",
      "",
      "Options:",
      "  --input <file>       Parsed replay JSON. Default: parsed/full/log.parsed.json",
      "  --output <file>      Explicit normalized replay path",
      "  --debug <file>       Explicit normalized debug path",
      "  --full-dir <dir>     Normalized full output directory. Default: normalized/full",
      "  --debug-dir <dir>    Normalized debug directory. Default: normalized/debug",
      "  --debug-prefix <id>  Prefix for split debug files. Default: log",
      "  --chunk-size <n>     Number of frames per state chunk. Default: 250",
      "  --revision <n>       Revision number for normalized output. Default: 1",
      "  --help, -h           Show this help",
    ].join("\n"),
  );
}

function buildNormalizedReplay(parsed, revision, debug) {
  validateParsedShape(parsed, debug);

  const frames = Array.isArray(parsed.frames) ? parsed.frames : [];
  const lastFrameIndex = frames.length > 0 ? frames[frames.length - 1].frameIndex : 0;

  const runtime = {
    players: new Map(),
    playerSessions: new Map(),
    entities: new Map(),
    reviewCases: new Map(),
    activeUnitSessionByPlayerId: new Map(),
    activeUnitSessionByEntityId: new Map(),
    activeReviewCaseByEntityId: new Map(),
    unitSessionSequenceByEntityId: new Map(),
    lastStateFrameByEntityId: new Map(),
    lastLifeStateByEntityId: new Map(),
    reviewCaseSequence: 0,
    normEventSequenceByFrame: new Map(),
    currentFrameIndex: 0,
  };

  const normalizedFrames = [];

  for (const frame of frames) {
    runtime.currentFrameIndex = frame.frameIndex;
    const normalizedFrame = {
      frameIndex: frame.frameIndex,
      timeSec: frame.timeSec,
      events: [],
      states: [],
    };

    const rawEvents = Array.isArray(frame.events) ? frame.events : [];
    rawEvents.forEach((event, eventIndex) => {
      const produced = processParsedEvent(frame, event, eventIndex, runtime, debug);
      produced.forEach((normalizedEvent) => normalizedFrame.events.push(normalizedEvent));
    });

    const rawStates = Array.isArray(frame.states) ? frame.states : [];
    rawStates.forEach((state) => {
      const normalizedState = normalizeState(state, runtime, debug);
      normalizedFrame.states.push(normalizedState);
      applyStateEffects(normalizedState, frame.frameIndex, runtime, debug);
    });

    normalizedFrames.push(normalizedFrame);
  }

  finalizeOpenSessions(lastFrameIndex, runtime);
  finalizeEntities(lastFrameIndex, runtime);
  appendEntityDespawnEvents(normalizedFrames, frames, runtime);
  finalizePlayerSessions(lastFrameIndex, runtime);
  applyVehicleCrewInference(normalizedFrames, runtime);

  return {
    schemaVersion: SCHEMA_VERSION,
    revision,
    source: {
      parsedFile: path.basename(debug.sourceFile),
    },
    header: normalizeHeader(parsed.header),
    entities: mapToSortedObject(runtime.entities, (entity) => entity.entityId),
    players: mapToSortedObject(runtime.players, (player) => player.playerId),
    playerSessions: mapToSortedObject(runtime.playerSessions, (session) => session.sessionId),
    reviewCases: mapToSortedObject(runtime.reviewCases, (reviewCase) => reviewCase.caseId),
    frames: normalizedFrames,
  };
}

function validateParsedShape(parsed, debug) {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Parsed input must be an object.");
  }

  if (!parsed.header || typeof parsed.header !== "object") {
    debug.validation.push({
      level: "warning",
      message: "Input has no parsed.header object.",
    });
  }

  if (!Array.isArray(parsed.frames)) {
    throw new Error("Parsed input must contain a frames array.");
  }
}

function normalizeHeader(header) {
  const safeHeader = header && typeof header === "object" ? header : {};
  return {
    mapName: safeHeader.mapName ?? null,
    missionName: safeHeader.missionName ?? null,
    replayTimestamp: safeHeader.replayTimestamp ?? null,
    gameTime: normalizeGameTime(safeHeader.gameTime),
    loggerVersion: safeHeader.loggerVersion ?? null,
    initialMarkers: Array.isArray(safeHeader.initialMarkers) ? safeHeader.initialMarkers : [],
  };
}

function normalizeGameTime(gameTime) {
  const safeGameTime = gameTime && typeof gameTime === "object" ? gameTime : {};
  return {
    year: safeGameTime.year ?? null,
    month: safeGameTime.month ?? null,
    day: safeGameTime.day ?? null,
    hour: safeGameTime.hour ?? null,
    minute: safeGameTime.minute ?? null,
  };
}

function processParsedEvent(frame, event, eventIndex, runtime, debug) {
  switch (event.eventId) {
    case 0:
      return [buildRawEvent(frame, eventIndex, "message", { message: event.message ?? null })];
    case 1:
      registerUnitEntity(event, frame.frameIndex, runtime);
      return [
        buildRawEvent(frame, eventIndex, "unitInitialized", {
          entityId: event.entityId ?? null,
        }),
      ];
    case 2:
      registerVehicleEntity(event, frame.frameIndex, runtime);
      return [
        buildRawEvent(frame, eventIndex, "vehicleInitialized", {
          entityId: event.entityId ?? null,
          vehicleName: event.vehicleName ?? null,
          vehicleClassname: event.vehicleClassname ?? null,
          displayType: event.displayType ?? null,
          owner: event.owner ?? null,
        }),
      ];
    case 3:
      return processIdentityEvent(frame, event, eventIndex, runtime, debug);
    case 4:
      return [normalizeKillEvent(frame, event, eventIndex, runtime)];
    case 5:
      return [normalizeHitEvent(frame, event, eventIndex, runtime)];
    case 6:
      return [
        buildRawEvent(frame, eventIndex, "markerChanged", {
          marker: normalizeMarker(event.marker),
        }),
      ];
    case 7:
      return [normalizeActionEvent(frame, event, eventIndex, runtime)];
    default:
      debug.warnings.push(
        `Unknown eventId ${event.eventId} at frame ${frame.frameIndex}. Preserved as unknown.`,
      );
      return [
        buildRawEvent(frame, eventIndex, "unknown", {
          values: Array.isArray(event.values) ? event.values : [],
        }),
      ];
  }
}

function processIdentityEvent(frame, event, eventIndex, runtime, debug) {
  const entityId = event.entityId ?? null;
  ensureEntityExists(entityId, frame.frameIndex, runtime, { kind: "unit" });

  const steamId64 = normalizePlayerId(event.steamId64);
  const displayName = normalizePlayerName(event.newName);
  const identityEvent = buildRawEvent(frame, eventIndex, "identityChanged", {
    entityId,
    oldName: normalizePlayerName(event.oldName),
    newName: displayName,
    steamId64: event.steamId64 ?? "",
  });

  if (!steamId64) {
    const activeAssignment = runtime.activeUnitSessionByEntityId.get(entityId);
    if (!activeAssignment) {
      const lastClosedAssignment = findLatestClosedAssignmentByEntityId(entityId, runtime);
      if (
        lastClosedAssignment &&
        lastClosedAssignment.unitSession.endReason === "death" &&
        lastClosedAssignment.unitSession.endFrameIndex !== null &&
        lastClosedAssignment.unitSession.endFrameIndex <= frame.frameIndex
      ) {
        identityEvent.resolution = {
          status: "ignored",
          reason: "post_death_cleanup",
          statsCountable: false,
          playerId: lastClosedAssignment.playerId,
          playerSessionId: lastClosedAssignment.playerSession.sessionId,
          unitSessionId: lastClosedAssignment.unitSession.unitSessionId,
          reviewCaseId: null,
        };
        return [identityEvent];
      }

      const reviewCase = ensureReviewCase(runtime, {
        kind: "unconfirmed_identity",
        entityId,
        firstFrameIndex: frame.frameIndex,
        note: "Identity change without Steam ID and without an active unitSession.",
      });
      touchReviewCase(reviewCase, identityEvent.id, frame.frameIndex);
      identityEvent.resolution = {
        status: "anomalous",
        reason: "unconfirmed_identity",
        statsCountable: false,
        reviewCaseId: reviewCase.caseId,
      };
      return [identityEvent];
    }

    const disconnectedStillOwned = botNameContainsPlayerIdentity(
      displayName,
      runtime.players.get(activeAssignment.playerId)?.displayName || null,
    );

    if (!disconnectedStillOwned) {
      closeUnitSession(activeAssignment, frame.frameIndex, "disconnected_unowned", runtime);
      identityEvent.resolution = {
        status: "confirmed",
        reason: "disconnected_unowned",
        statsCountable: false,
        playerId: activeAssignment.playerId,
        playerSessionId: activeAssignment.playerSession.sessionId,
        unitSessionId: activeAssignment.unitSession.unitSessionId,
        reviewCaseId: null,
      };
      return [
        identityEvent,
        buildNormalizedEvent(frame.frameIndex, runtime, "playerConnectionChanged", {
          playerId: activeAssignment.playerId,
          playerSessionId: activeAssignment.playerSession.sessionId,
          unitSessionId: activeAssignment.unitSession.unitSessionId,
          entityId,
          connection: "disconnected",
          ownership: "unowned",
        }),
      ];
    }

    transitionUnitSessionPresence(
      activeAssignment.unitSession,
      "disconnected_owned",
      frame.frameIndex,
    );
    identityEvent.resolution = {
      status: "confirmed",
      reason: "disconnected_owned",
      statsCountable: activeAssignment.playerId !== null,
      playerId: activeAssignment.playerId,
      playerSessionId: activeAssignment.playerSession.sessionId,
      unitSessionId: activeAssignment.unitSession.unitSessionId,
      reviewCaseId: null,
    };
    return [
      identityEvent,
      buildNormalizedEvent(frame.frameIndex, runtime, "playerConnectionChanged", {
        playerId: activeAssignment.playerId,
        playerSessionId: activeAssignment.playerSession.sessionId,
        unitSessionId: activeAssignment.unitSession.unitSessionId,
        entityId,
        connection: "disconnected",
        ownership: "owned",
      }),
    ];
  }

  const player = ensurePlayer(steamId64, displayName, runtime);
  const playerSession = ensurePlayerSession(player.playerId, frame.frameIndex, runtime);
  const activeByPlayer = runtime.activeUnitSessionByPlayerId.get(player.playerId) || null;
  const activeByEntity = runtime.activeUnitSessionByEntityId.get(entityId) || null;
  const producedEvents = [];
  let resolutionReason = null;

  if (activeByEntity && activeByEntity.playerId !== player.playerId) {
    closeUnitSession(activeByEntity, frame.frameIndex, "reassigned_to_other_player", runtime);
    debug.warnings.push(
      `Entity ${entityId} was reassigned from player ${activeByEntity.playerId} to ${player.playerId} at frame ${frame.frameIndex}.`,
    );
    resolutionReason = "reassigned";
  }

  if (activeByPlayer && activeByPlayer.entityId === entityId) {
    transitionUnitSessionPresence(activeByPlayer.unitSession, "connected", frame.frameIndex);
    resolveReviewCaseForEntity(entityId, frame.frameIndex, player.playerId, runtime, identityEvent.id);
    identityEvent.resolution = {
      status: "confirmed",
      reason: "reconnected",
      statsCountable: true,
      playerId: player.playerId,
      playerSessionId: playerSession.sessionId,
      unitSessionId: activeByPlayer.unitSession.unitSessionId,
      reviewCaseId: null,
    };
    producedEvents.push(identityEvent);
    producedEvents.push(
      buildNormalizedEvent(frame.frameIndex, runtime, "playerConnectionChanged", {
        playerId: player.playerId,
        playerSessionId: playerSession.sessionId,
        unitSessionId: activeByPlayer.unitSession.unitSessionId,
        entityId,
        connection: "connected",
      }),
    );
    return producedEvents;
  }

  if (activeByPlayer && activeByPlayer.entityId !== entityId) {
    const fromUnitSessionId = activeByPlayer.unitSession.unitSessionId;
    const fromEntityId = activeByPlayer.entityId;
    closeUnitSession(activeByPlayer, frame.frameIndex, "switched_entity", runtime);
    resolutionReason = "switched_entity";
    producedEvents.push(
      buildNormalizedEvent(frame.frameIndex, runtime, "playerSwitchedEntity", {
        playerId: player.playerId,
        playerSessionId: playerSession.sessionId,
        fromEntityId,
        fromUnitSessionId,
      }),
    );
  }

  const unitSession = openUnitSession(playerSession, player.playerId, entityId, frame.frameIndex, runtime);

  resolveReviewCaseForEntity(entityId, frame.frameIndex, player.playerId, runtime, identityEvent.id);
  identityEvent.resolution = {
    status: "confirmed",
    reason: resolutionReason,
    statsCountable: true,
    playerId: player.playerId,
    playerSessionId: playerSession.sessionId,
    unitSessionId: unitSession.unitSessionId,
    reviewCaseId: null,
  };
  producedEvents.unshift(identityEvent);

  const lastNormEvent = producedEvents[producedEvents.length - 1];
  if (lastNormEvent && lastNormEvent.kind === "playerSwitchedEntity") {
    lastNormEvent.toEntityId = entityId;
    lastNormEvent.toUnitSessionId = unitSession.unitSessionId;
  }

  producedEvents.push(
    buildNormalizedEvent(frame.frameIndex, runtime, "playerAssigned", {
      playerId: player.playerId,
      playerSessionId: playerSession.sessionId,
      unitSessionId: unitSession.unitSessionId,
      entityId,
      displayName: player.displayName,
    }),
  );

  return producedEvents;
}

function registerUnitEntity(event, frameIndex, runtime) {
  const entityId = event.entityId ?? null;
  runtime.entities.set(entityId, {
    entityId,
    kind: "unit",
    className: event.unitClassname ?? null,
    displayType: event.displayType ?? null,
    sideId: event.sideId ?? null,
    group: event.group ?? null,
    slot: event.slot ?? null,
    spawnFrameIndex: frameIndex,
    despawnFrameIndex: null,
    neverClaimedByPlayer: true,
  });
}

function registerVehicleEntity(event, frameIndex, runtime) {
  const entityId = event.entityId ?? null;
  runtime.entities.set(entityId, {
    entityId,
    kind: classifyVehicleKind(event.displayType),
    name: event.vehicleName ?? null,
    className: event.vehicleClassname ?? null,
    displayType: event.displayType ?? null,
    sideId: null,
    group: null,
    slot: null,
    spawnFrameIndex: frameIndex,
    despawnFrameIndex: null,
    neverClaimedByPlayer: true,
  });
}

function classifyVehicleKind(displayType) {
  const type = typeof displayType === "string" ? displayType.toLowerCase() : "";
  if (type === "staticweapon") {
    return "staticWeapon";
  }
  if (type) {
    return "vehicle";
  }
  return "unknown";
}

function ensureEntityExists(entityId, frameIndex, runtime, seed = {}) {
  if (runtime.entities.has(entityId)) {
    return runtime.entities.get(entityId);
  }

  const entity = {
    entityId,
    kind: seed.kind ?? "unknown",
    className: seed.className ?? null,
    displayType: seed.displayType ?? null,
    sideId: seed.sideId ?? null,
    group: seed.group ?? null,
    slot: seed.slot ?? null,
    spawnFrameIndex: frameIndex,
    despawnFrameIndex: null,
    neverClaimedByPlayer: true,
  };
  runtime.entities.set(entityId, entity);
  return entity;
}

function ensurePlayer(playerId, displayName, runtime) {
  const existing = runtime.players.get(playerId);
  if (existing) {
    if (displayName) {
      existing.displayName = displayName;
    }
    return existing;
  }

  const player = {
    playerId,
    displayName: displayName || playerId,
  };
  runtime.players.set(playerId, player);
  return player;
}

function ensurePlayerSession(playerId, frameIndex, runtime) {
  const existing = runtime.playerSessions.get(playerId);
  if (existing) {
    return existing;
  }

  const playerSession = {
    sessionId: `ps-${playerId}-0`,
    playerId,
    startFrameIndex: frameIndex,
    endFrameIndex: null,
    endReason: null,
    unitSessions: [],
  };

  runtime.playerSessions.set(playerId, playerSession);
  return playerSession;
}

function openUnitSession(playerSession, playerId, entityId, frameIndex, runtime) {
  const entity = ensureEntityExists(entityId, frameIndex, runtime, { kind: "unit" });
  entity.neverClaimedByPlayer = false;

  const nextSequence = runtime.unitSessionSequenceByEntityId.get(entityId) || 0;
  runtime.unitSessionSequenceByEntityId.set(entityId, nextSequence + 1);

  const unitSession = {
    unitSessionId: `us-${entityId}-${nextSequence}`,
    entityId,
    startFrameIndex: frameIndex,
    endFrameIndex: null,
    endReason: null,
    segments: [
      {
        startFrameIndex: frameIndex,
        endFrameIndex: null,
        presence: "connected",
      },
    ],
  };

  playerSession.unitSessions.push(unitSession);

  const active = {
    playerId,
    entityId,
    playerSession,
    unitSession,
  };

  runtime.activeUnitSessionByPlayerId.set(playerId, active);
  runtime.activeUnitSessionByEntityId.set(entityId, active);

  return unitSession;
}

function closeUnitSession(activeAssignment, frameIndex, endReason, runtime) {
  const unitSession = activeAssignment.unitSession;
  if (unitSession.endFrameIndex !== null) {
    return;
  }

  unitSession.endFrameIndex = frameIndex;
  unitSession.endReason = endReason;

  const currentSegment = getOpenSegment(unitSession);
  if (currentSegment) {
    currentSegment.endFrameIndex = frameIndex;
  }

  runtime.activeUnitSessionByPlayerId.delete(activeAssignment.playerId);
  runtime.activeUnitSessionByEntityId.delete(activeAssignment.entityId);
}

function findLatestClosedAssignmentByEntityId(entityId, runtime) {
  let latest = null;

  for (const playerSession of runtime.playerSessions.values()) {
    const unitSessions = Array.isArray(playerSession.unitSessions) ? playerSession.unitSessions : [];
    for (const unitSession of unitSessions) {
      if (unitSession.entityId !== entityId || unitSession.endFrameIndex === null) {
        continue;
      }

      if (!latest || unitSession.endFrameIndex > latest.unitSession.endFrameIndex) {
        latest = {
          playerId: playerSession.playerId,
          playerSession,
          unitSession,
        };
      }
    }
  }

  return latest;
}

function transitionUnitSessionPresence(unitSession, presence, frameIndex) {
  const currentSegment = getOpenSegment(unitSession);
  if (!currentSegment) {
    unitSession.segments.push({
      startFrameIndex: frameIndex,
      endFrameIndex: null,
      presence,
    });
    return;
  }

  if (currentSegment.presence === presence) {
    return;
  }

  if (currentSegment.startFrameIndex === frameIndex) {
    currentSegment.presence = presence;
    return;
  }

  currentSegment.endFrameIndex = frameIndex - 1;
  unitSession.segments.push({
    startFrameIndex: frameIndex,
    endFrameIndex: null,
    presence,
  });
}

function getOpenSegment(unitSession) {
  if (!unitSession || !Array.isArray(unitSession.segments) || unitSession.segments.length === 0) {
    return null;
  }
  const last = unitSession.segments[unitSession.segments.length - 1];
  return last.endFrameIndex === null ? last : null;
}

function normalizeKillEvent(frame, event, eventIndex, runtime) {
  const victimEntity = runtime.entities.get(event.victimId ?? null) || null;
  const killerRef = lookupAttribution(event.killerId, runtime);
  const victimRef = lookupAttribution(event.victimId, runtime);
  return buildRawEvent(frame, eventIndex, getDestructionEventKind(victimEntity), {
    eventTime: event.eventTime ?? null,
    killerEntityId: event.killerId ?? null,
    killerPlayerId: killerRef.playerId,
    killerPlayerSessionId: killerRef.playerSessionId,
    killerUnitSessionId: killerRef.unitSessionId,
    killerAttribution: killerRef.attribution,
    victimEntityId: event.victimId ?? null,
    victimEntityKind: victimEntity?.kind ?? null,
    victimClassName: victimEntity?.className ?? null,
    victimDisplayType: victimEntity?.displayType ?? null,
    victimPlayerId: victimRef.playerId,
    victimPlayerSessionId: victimRef.playerSessionId,
    victimUnitSessionId: victimRef.unitSessionId,
    victimAttribution: victimRef.attribution,
    weapon: event.weapon ?? null,
    weaponClassname: event.weaponClassname ?? null,
    ammoClass: event.ammoClass ?? null,
    magazine: event.magazine ?? null,
    distance: event.distance ?? null,
  });
}

function getDestructionEventKind(victimEntity) {
  if (!victimEntity || !victimEntity.kind) {
    return "kill";
  }
  switch (victimEntity.kind) {
    case "vehicle":
      return "vehicleDestroyed";
    case "staticWeapon":
      return "staticWeaponDestroyed";
    default:
      return "kill";
  }
}

function normalizeHitEvent(frame, event, eventIndex, runtime) {
  const sourceRef = lookupAttribution(event.sourceId, runtime, event.resolvedSourceId);
  const targetRef = lookupAttribution(event.targetId, runtime);
  return buildRawEvent(frame, eventIndex, "hit", {
    eventTime: event.eventTime ?? null,
    sourceEntityId: event.sourceId ?? null,
    sourcePlayerId: sourceRef.playerId,
    sourcePlayerSessionId: sourceRef.playerSessionId,
    sourceUnitSessionId: sourceRef.unitSessionId,
    sourceAttribution: sourceRef.attribution,
    targetEntityId: event.targetId ?? null,
    targetPlayerId: targetRef.playerId,
    targetPlayerSessionId: targetRef.playerSessionId,
    targetUnitSessionId: targetRef.unitSessionId,
    targetAttribution: targetRef.attribution,
    weapon: event.weapon ?? null,
    weaponClassname: event.weaponClassname ?? null,
    magazine: event.magazine ?? null,
    distance: event.distance ?? null,
    value: event.value ?? null,
    isUnconscious: event.isUnconscious ?? null,
    damageSource: event.damageSource ?? null,
    resolvedSourceId: event.resolvedSourceId ?? null,
  });
}

function normalizeActionEvent(frame, event, eventIndex, runtime) {
  const sourceRef = lookupAttribution(event.sourceId, runtime);
  const targetRef = lookupAttribution(event.targetId, runtime);
  return buildRawEvent(frame, eventIndex, "action", {
    eventTime: event.eventTime ?? null,
    sourceEntityId: event.sourceId ?? null,
    sourcePlayerId: sourceRef.playerId,
    sourcePlayerSessionId: sourceRef.playerSessionId,
    sourceUnitSessionId: sourceRef.unitSessionId,
    sourceAttribution: sourceRef.attribution,
    targetEntityId: event.targetId ?? null,
    targetPlayerId: targetRef.playerId,
    targetPlayerSessionId: targetRef.playerSessionId,
    targetUnitSessionId: targetRef.unitSessionId,
    targetAttribution: targetRef.attribution,
    action: event.action ?? null,
    value: event.value ?? null,
    isUnconscious: event.isUnconscious ?? null,
    isPlayer: event.isPlayer ?? null,
  });
}

function lookupAttribution(entityId, runtime, fallbackEntityId = null) {
  const primary = runtime.activeUnitSessionByEntityId.get(entityId);
  if (primary) {
    return {
      playerId: primary.playerId,
      playerSessionId: primary.playerSession.sessionId,
      unitSessionId: primary.unitSession.unitSessionId,
      attribution: {
        status: "confirmed",
        statsCountable: true,
        reviewCaseId: null,
      },
    };
  }

  const latestClosedPrimary = findLatestClosedAssignmentByEntityId(entityId, runtime);
  if (
    latestClosedPrimary &&
    latestClosedPrimary.unitSession.endReason === "death" &&
    latestClosedPrimary.unitSession.endFrameIndex !== null &&
    latestClosedPrimary.unitSession.endFrameIndex <= runtime.currentFrameIndex
  ) {
      return {
        playerId: latestClosedPrimary.playerId,
        playerSessionId: latestClosedPrimary.playerSession.sessionId,
        unitSessionId: latestClosedPrimary.unitSession.unitSessionId,
        attribution: {
          status: "confirmed",
          reason: "posthumous",
          statsCountable: true,
          reviewCaseId: null,
        },
      };
  }

  const reviewPrimary = runtime.activeReviewCaseByEntityId.get(entityId);
  if (reviewPrimary) {
    touchReviewCase(reviewPrimary, null, runtime.currentFrameIndex);
    return {
      playerId: null,
      playerSessionId: null,
      unitSessionId: null,
      attribution: {
        status: "anomalous",
        reason: reviewPrimary.kind,
        statsCountable: false,
        reviewCaseId: reviewPrimary.caseId,
      },
    };
  }

  if (fallbackEntityId !== null && fallbackEntityId !== undefined) {
    const fallback = runtime.activeUnitSessionByEntityId.get(fallbackEntityId);
    if (fallback) {
      return {
        playerId: fallback.playerId,
        playerSessionId: fallback.playerSession.sessionId,
        unitSessionId: fallback.unitSession.unitSessionId,
        attribution: {
          status: "confirmed",
          mode: "resolved_source",
          statsCountable: true,
          reviewCaseId: null,
        },
      };
    }

    const latestClosedFallback = findLatestClosedAssignmentByEntityId(fallbackEntityId, runtime);
    if (
      latestClosedFallback &&
      latestClosedFallback.unitSession.endReason === "death" &&
      latestClosedFallback.unitSession.endFrameIndex !== null &&
      latestClosedFallback.unitSession.endFrameIndex <= runtime.currentFrameIndex
    ) {
      return {
        playerId: latestClosedFallback.playerId,
        playerSessionId: latestClosedFallback.playerSession.sessionId,
        unitSessionId: latestClosedFallback.unitSession.unitSessionId,
        attribution: {
          status: "confirmed",
          reason: "posthumous",
          mode: "resolved_source",
          statsCountable: true,
          reviewCaseId: null,
        },
      };
    }

    const reviewFallback = runtime.activeReviewCaseByEntityId.get(fallbackEntityId);
    if (reviewFallback) {
      touchReviewCase(reviewFallback, null, runtime.currentFrameIndex);
      return {
        playerId: null,
        playerSessionId: null,
        unitSessionId: null,
        attribution: {
          status: "anomalous",
          reason: reviewFallback.kind,
          statsCountable: false,
          reviewCaseId: reviewFallback.caseId,
        },
      };
    }
  }

  return {
    playerId: null,
    playerSessionId: null,
    unitSessionId: null,
    attribution: {
      status: "none",
      statsCountable: false,
      reviewCaseId: null,
    },
  };
}

function normalizeState(state, runtime, debug) {
  ensureEntityExists(state.entityId, runtime.currentFrameIndex, runtime, { kind: "unknown" });
  runtime.lastStateFrameByEntityId.set(state.entityId, runtime.currentFrameIndex);
  const lifeState = normalizeLifeState(state.stateValue, debug);
  runtime.lastLifeStateByEntityId.set(state.entityId, lifeState);
  return {
    entityId: state.entityId ?? null,
    x: state.x ?? null,
    y: state.y ?? null,
    z: state.z ?? null,
    dir: state.dir ?? null,
    stateValue: state.stateValue ?? null,
    lifeState,
    linkedEntityId: state.linkedEntityId ?? null,
  };
}

function normalizeLifeState(stateValue, debug) {
  if (stateValue === null || stateValue === undefined) {
    return "alive";
  }

  if (!Number.isInteger(stateValue)) {
    return "alive";
  }

  if (stateValue === 0) {
    return "alive";
  }
  if (stateValue === 1) {
    return "dead";
  }
  if (stateValue === 2) {
    return "unconscious";
  }

  debug.warnings.push(`Unknown integer stateValue ${stateValue} defaulted to alive lifeState.`);
  return "alive";
}

function applyStateEffects(state, frameIndex, runtime) {
  if (state.lifeState !== "dead") {
    return;
  }

  const activeAssignment = runtime.activeUnitSessionByEntityId.get(state.entityId);
  if (!activeAssignment) {
    return;
  }

  closeUnitSession(activeAssignment, frameIndex, "death", runtime);
}

function finalizeOpenSessions(lastFrameIndex, runtime) {
  for (const activeAssignment of runtime.activeUnitSessionByPlayerId.values()) {
    closeUnitSession(activeAssignment, lastFrameIndex, "mission_end", runtime);
  }
}

function finalizeEntities(lastFrameIndex, runtime) {
  for (const entity of runtime.entities.values()) {
    if (entity.spawnFrameIndex === null || entity.spawnFrameIndex === undefined) {
      entity.spawnFrameIndex = 0;
    }
    if (entity.despawnFrameIndex === null) {
      const lastStateFrame = runtime.lastStateFrameByEntityId.get(entity.entityId);
      entity.despawnFrameIndex =
        Number.isFinite(lastStateFrame) ? lastStateFrame : lastFrameIndex;
    }
  }
}

function appendEntityDespawnEvents(normalizedFrames, sourceFrames, runtime) {
  if (!Array.isArray(normalizedFrames) || normalizedFrames.length === 0) {
    return;
  }

  const normalizedFrameByIndex = new Map(normalizedFrames.map((frame) => [frame.frameIndex, frame]));
  const sourceFrameIndexes = sourceFrames.map((frame) => frame.frameIndex);
  const freezeEndFrameIndex = findFreezeEndFrameIndex(sourceFrames);

  for (const entity of runtime.entities.values()) {
    const lastStateFrame = runtime.lastStateFrameByEntityId.get(entity.entityId);
    const lastLifeState = runtime.lastLifeStateByEntityId.get(entity.entityId);
    if (!Number.isFinite(lastStateFrame) || lastLifeState === "dead") {
      continue;
    }

    const despawnFrameIndex = findNextFrameIndex(sourceFrameIndexes, lastStateFrame);
    if (despawnFrameIndex === null) {
      continue;
    }

    const targetFrame = normalizedFrameByIndex.get(despawnFrameIndex);
    if (!targetFrame) {
      continue;
    }

    targetFrame.events.push(
      buildNormalizedEvent(despawnFrameIndex, runtime, "entityDespawned", {
        entityId: entity.entityId,
        entityKind: entity.kind ?? null,
        className: entity.className ?? null,
        displayType: entity.displayType ?? null,
        reason: inferDespawnReason(entity, despawnFrameIndex, freezeEndFrameIndex),
        lastStateFrameIndex: lastStateFrame,
      }),
    );
  }
}

function findFreezeEndFrameIndex(sourceFrames) {
  for (const frame of sourceFrames) {
    for (const event of frame.events || []) {
      if (event && typeof event.message === "string" && event.message.includes("Конец фризтайма")) {
        return frame.frameIndex;
      }
    }
  }
  return null;
}

function findNextFrameIndex(frameIndexes, currentFrameIndex) {
  for (const frameIndex of frameIndexes) {
    if (frameIndex > currentFrameIndex) {
      return frameIndex;
    }
  }
  return null;
}

function inferDespawnReason(entity, despawnFrameIndex, freezeEndFrameIndex) {
  if (
    entity?.kind === "unit" &&
    entity?.neverClaimedByPlayer === true &&
    freezeEndFrameIndex !== null &&
    despawnFrameIndex === freezeEndFrameIndex
  ) {
    return "freeze_cleanup";
  }
  return "despawned";
}

function finalizePlayerSessions(lastFrameIndex, runtime) {
  for (const playerSession of runtime.playerSessions.values()) {
    if (playerSession.unitSessions.length === 0) {
      playerSession.endFrameIndex = playerSession.startFrameIndex;
      playerSession.endReason = "empty";
      continue;
    }

    const sortedUnitSessions = [...playerSession.unitSessions].sort(
      (left, right) => left.startFrameIndex - right.startFrameIndex,
    );

    playerSession.startFrameIndex = sortedUnitSessions[0].startFrameIndex;
    playerSession.endFrameIndex =
      sortedUnitSessions[sortedUnitSessions.length - 1].endFrameIndex ?? lastFrameIndex;
    playerSession.endReason =
      sortedUnitSessions[sortedUnitSessions.length - 1].endReason ?? "mission_end";
    playerSession.unitSessions = sortedUnitSessions;
  }
}

function applyVehicleCrewInference(normalizedFrames, runtime) {
  if (!Array.isArray(normalizedFrames) || normalizedFrames.length === 0) {
    return;
  }

  const frameByIndex = new Map(normalizedFrames.map((frame) => [frame.frameIndex, frame]));

  for (const frame of normalizedFrames) {
    for (const event of frame.events) {
      if (isVehicleCrewKillInferenceCandidate(event, runtime)) {
        const inferred = inferVehicleCrewAttribution(
          frame.frameIndex,
          event,
          frameByIndex,
          runtime,
          {
            actorEntityIdField: "killerEntityId",
            actorPlayerIdField: "killerPlayerId",
            actorPlayerSessionIdField: "killerPlayerSessionId",
            actorUnitSessionIdField: "killerUnitSessionId",
            actorAttributionField: "killerAttribution",
            counterpartEntityIdField: "victimEntityId",
          },
        );
        if (!inferred) {
          continue;
        }

        applyVehicleCrewInferredAttribution(event, inferred, runtime, frame.frameIndex);
        continue;
      }

      if (!isVehicleCrewHitInferenceCandidate(event, runtime)) {
        continue;
      }

      const inferred = inferVehicleCrewAttribution(
        frame.frameIndex,
        event,
        frameByIndex,
        runtime,
        {
          actorEntityIdField: "sourceEntityId",
          actorPlayerIdField: "sourcePlayerId",
          actorPlayerSessionIdField: "sourcePlayerSessionId",
          actorUnitSessionIdField: "sourceUnitSessionId",
          actorAttributionField: "sourceAttribution",
          counterpartEntityIdField: "targetEntityId",
        },
      );
      if (!inferred) {
        continue;
      }

      applyVehicleCrewInferredAttribution(event, inferred, runtime, frame.frameIndex);
    }
  }
}

function isVehicleCrewKillInferenceCandidate(event, runtime) {
  if (!event || !["kill", "vehicleDestroyed", "staticWeaponDestroyed"].includes(event.kind)) {
    return false;
  }

  if (event.killerPlayerId !== null || event.killerAttribution?.status !== "none") {
    return false;
  }

  const killerEntity = runtime.entities.get(event.killerEntityId ?? null) || null;
  return killerEntity?.kind === "vehicle" || killerEntity?.kind === "staticWeapon";
}

function isVehicleCrewHitInferenceCandidate(event, runtime) {
  if (!event || event.kind !== "hit") {
    return false;
  }

  if (event.sourcePlayerId !== null || event.sourceAttribution?.status !== "none") {
    return false;
  }

  const sourceEntity = runtime.entities.get(event.sourceEntityId ?? null) || null;
  return sourceEntity?.kind === "vehicle" || sourceEntity?.kind === "staticWeapon";
}

function inferVehicleCrewAttribution(frameIndex, subjectEvent, frameByIndex, runtime, config) {
  const frame = frameByIndex.get(frameIndex);
  if (!frame) {
    return null;
  }

  const actorEntityId = subjectEvent[config.actorEntityIdField] ?? null;
  const crewAssignments = getCrewAssignmentsForLinkedEntity(frame, actorEntityId, runtime);
  if (crewAssignments.length === 0) {
    return null;
  }

  const candidateByEntityId = new Map(
    crewAssignments.map((assignment) => [assignment.entityId, assignment]),
  );
  const scores = new Map();
  const searchOffsets = buildSearchOffsets(12);

  for (const offset of searchOffsets) {
    const searchFrame = frameByIndex.get(frameIndex + offset);
    if (!searchFrame) {
      continue;
    }

    for (const event of searchFrame.events) {
      const evidence = scoreVehicleCrewEvidence(
        event,
        subjectEvent,
        actorEntityId,
        candidateByEntityId,
        Math.abs(offset),
        config.counterpartEntityIdField,
      );
      if (!evidence) {
        continue;
      }

      const current = scores.get(evidence.entityId) || {
        score: 0,
        evidenceEventIds: [],
        playerId: evidence.assignment.playerId,
        playerSessionId: evidence.assignment.playerSessionId,
        unitSessionId: evidence.assignment.unitSessionId,
      };

      current.score += evidence.score;
      if (!current.evidenceEventIds.includes(event.id)) {
        current.evidenceEventIds.push(event.id);
      }
      scores.set(evidence.entityId, current);
    }
  }

  if (scores.size === 0) {
    return null;
  }

  const ranked = [...scores.entries()]
    .map(([entityId, value]) => ({
      entityId,
      ...value,
    }))
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }
      return String(left.entityId).localeCompare(String(right.entityId));
    });

  if (ranked.length > 1 && ranked[0].score === ranked[1].score) {
    return null;
  }

  return ranked[0];
}

function applyVehicleCrewInferredAttribution(event, inferred, runtime, frameIndex) {
  const actorEntityId =
    event.killerEntityId ?? event.sourceEntityId ?? event.entityId ?? null;
  const reviewCase = ensureReviewCase(runtime, {
    kind: "vehicle_crew_activity",
    entityId: actorEntityId,
    playerId: inferred.playerId,
    firstFrameIndex: frameIndex,
    note: "Vehicle-origin event inferred from crew snapshot and nearby crew combat activity.",
    trackActive: false,
  });

  touchReviewCase(reviewCase, event.id, frameIndex);
  inferred.evidenceEventIds.forEach((eventId) => touchReviewCase(reviewCase, eventId, frameIndex));

  if (event.killerEntityId !== undefined) {
    event.killerPlayerId = inferred.playerId;
    event.killerPlayerSessionId = inferred.playerSessionId;
    event.killerUnitSessionId = inferred.unitSessionId;
    event.killerAttribution = {
      status: "anomalous",
      reason: "vehicle_crew_activity",
      mode: "crew_snapshot_activity",
      statsCountable: false,
      reviewCaseId: reviewCase.caseId,
    };
    return;
  }

  event.sourcePlayerId = inferred.playerId;
  event.sourcePlayerSessionId = inferred.playerSessionId;
  event.sourceUnitSessionId = inferred.unitSessionId;
  event.sourceAttribution = {
    status: "anomalous",
    reason: "vehicle_crew_activity",
    mode: "crew_snapshot_activity",
    statsCountable: false,
    reviewCaseId: reviewCase.caseId,
  };
}

function getCrewAssignmentsForLinkedEntity(frame, linkedEntityId, runtime) {
  const assignments = [];
  const states = Array.isArray(frame.states) ? frame.states : [];

  for (const state of states) {
    if (state.linkedEntityId !== linkedEntityId) {
      continue;
    }

    const assignment = findAssignmentCoveringFrame(state.entityId, frame.frameIndex, runtime);
    if (!assignment) {
      continue;
    }

    assignments.push({
      entityId: state.entityId,
      playerId: assignment.playerId,
      playerSessionId: assignment.playerSession.sessionId,
      unitSessionId: assignment.unitSession.unitSessionId,
    });
  }

  return assignments;
}

function findAssignmentCoveringFrame(entityId, frameIndex, runtime) {
  for (const playerSession of runtime.playerSessions.values()) {
    const unitSessions = Array.isArray(playerSession.unitSessions) ? playerSession.unitSessions : [];
    for (const unitSession of unitSessions) {
      if (unitSession.entityId !== entityId) {
        continue;
      }

      const endFrameIndex = unitSession.endFrameIndex ?? frameIndex;
      if (unitSession.startFrameIndex <= frameIndex && frameIndex <= endFrameIndex) {
        return {
          playerId: playerSession.playerId,
          playerSession,
          unitSession,
        };
      }
    }
  }

  return null;
}

function buildSearchOffsets(maxDistance) {
  const offsets = [0];
  for (let distance = 1; distance <= maxDistance; distance += 1) {
    offsets.push(-distance, distance);
  }
  return offsets;
}

function scoreVehicleCrewEvidence(
  event,
  subjectEvent,
  actorEntityId,
  candidateByEntityId,
  frameDistance,
  counterpartEntityIdField,
) {
  if (!event || event.id === subjectEvent.id) {
    return null;
  }

  if (event.kind === "hit") {
    const assignment = candidateByEntityId.get(event.sourceEntityId ?? null);
    if (!assignment) {
      return null;
    }

    let score = 40 - frameDistance;
    if (event.targetEntityId === subjectEvent[counterpartEntityIdField]) {
      score += 100;
    }
    if (event.resolvedSourceId === actorEntityId) {
      score += 60;
    }
    if (event.sourcePlayerId !== null) {
      score += 10;
    }

    return score > 0
      ? {
          entityId: assignment.entityId,
          assignment,
          score,
        }
      : null;
  }

  if (!["kill", "vehicleDestroyed", "staticWeaponDestroyed"].includes(event.kind)) {
    return null;
  }

  const assignment = candidateByEntityId.get(event.killerEntityId ?? null);
  if (!assignment) {
    return null;
  }

  let score = 50 - frameDistance;
  if (event.victimEntityId === subjectEvent[counterpartEntityIdField]) {
    score += 120;
  }
  if (event.killerPlayerId !== null) {
    score += 10;
  }

  return score > 0
    ? {
        entityId: assignment.entityId,
        assignment,
        score,
      }
    : null;
}

function buildRawEvent(frame, eventIndex, kind, payload) {
  return {
    id: `raw-${frame.frameIndex}-${eventIndex}`,
    source: "raw",
    eventId: payload.eventId ?? inferEventIdFromKind(kind),
    kind,
    ...payload,
  };
}

function buildNormalizedEvent(frameIndex, runtime, kind, payload) {
  const nextSequence = runtime.normEventSequenceByFrame.get(frameIndex) || 0;
  runtime.normEventSequenceByFrame.set(frameIndex, nextSequence + 1);
  return {
    id: `norm-${frameIndex}-${nextSequence}`,
    source: "normalized",
    eventId: null,
    kind,
    ...payload,
  };
}

function inferEventIdFromKind(kind) {
  switch (kind) {
    case "message":
      return 0;
    case "unitInitialized":
      return 1;
    case "vehicleInitialized":
      return 2;
    case "identityChanged":
    case "playerAssigned":
    case "playerConnectionChanged":
      return 3;
    case "kill":
    case "vehicleDestroyed":
    case "staticWeaponDestroyed":
      return 4;
    case "hit":
      return 5;
    case "markerChanged":
      return 6;
    case "action":
      return 7;
    default:
      return null;
  }
}

function normalizePlayerId(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizePlayerName(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function stripBotPrefix(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/^\(бот\)\s*/i, "").trim();
}

function botNameContainsPlayerIdentity(botName, playerName) {
  const normalizedBotName = stripBotPrefix(botName).toLocaleLowerCase();
  const normalizedPlayerName = String(playerName || "").trim().toLocaleLowerCase();
  if (!normalizedBotName || !normalizedPlayerName) {
    return false;
  }
  return normalizedBotName.includes(normalizedPlayerName);
}

function normalizeMarker(marker) {
  if (!marker || typeof marker !== "object") {
    return null;
  }
  return {
    markerId: marker.markerId ?? null,
    shape: marker.shape ?? null,
    icon: marker.icon ?? null,
    brush: marker.brush ?? null,
    color: marker.color ?? null,
    position: marker.position
      ? {
          x: marker.position.x ?? null,
          y: marker.position.y ?? null,
          z: marker.position.z ?? null,
        }
      : null,
    size: marker.size
      ? {
          x: marker.size.x ?? null,
          y: marker.size.y ?? null,
        }
      : null,
    dir: marker.dir ?? null,
    text: marker.text ?? null,
    alpha: marker.alpha ?? null,
  };
}

function ensureReviewCase(runtime, seed) {
  const existing = runtime.activeReviewCaseByEntityId.get(seed.entityId);
  if (existing && existing.kind === seed.kind) {
    return existing;
  }

  const caseId = `case-${String(runtime.reviewCaseSequence).padStart(4, "0")}`;
  runtime.reviewCaseSequence += 1;

  const reviewCase = {
    caseId,
    kind: seed.kind,
    status: "open",
    entityId: seed.entityId ?? null,
    playerId: seed.playerId ?? null,
    firstFrameIndex: seed.firstFrameIndex ?? runtime.currentFrameIndex,
    lastFrameIndex: seed.firstFrameIndex ?? runtime.currentFrameIndex,
    resolvedFrameIndex: null,
    resolution: null,
    evidenceEventIds: [],
    notes: seed.note ? [seed.note] : [],
  };

  runtime.reviewCases.set(caseId, reviewCase);
  if (seed.trackActive !== false) {
    runtime.activeReviewCaseByEntityId.set(reviewCase.entityId, reviewCase);
  }
  return reviewCase;
}

function touchReviewCase(reviewCase, eventId, frameIndex) {
  if (!reviewCase) {
    return;
  }

  reviewCase.lastFrameIndex = frameIndex;
  if (eventId && !reviewCase.evidenceEventIds.includes(eventId)) {
    reviewCase.evidenceEventIds.push(eventId);
  }
}

function resolveReviewCaseForEntity(entityId, frameIndex, playerId, runtime, evidenceEventId = null) {
  const reviewCase = runtime.activeReviewCaseByEntityId.get(entityId);
  if (!reviewCase) {
    return null;
  }

  touchReviewCase(reviewCase, evidenceEventId, frameIndex);
  reviewCase.status = "resolved";
  reviewCase.playerId = playerId ?? reviewCase.playerId;
  reviewCase.resolvedFrameIndex = frameIndex;
  reviewCase.resolution = {
    kind: "confirmed_identity",
    playerId: playerId ?? null,
  };
  runtime.activeReviewCaseByEntityId.delete(entityId);
  return reviewCase;
}

function buildDebugStats(normalized) {
  const entities = Object.values(normalized.entities);
  const players = Object.values(normalized.players);
  const playerSessions = Object.values(normalized.playerSessions);
  const reviewCases = Object.values(normalized.reviewCases || {});
  const unitSessionCount = playerSessions.reduce(
    (sum, playerSession) => sum + playerSession.unitSessions.length,
    0,
  );
  const frameCount = normalized.frames.length;
  const eventCount = normalized.frames.reduce((sum, frame) => sum + frame.events.length, 0);
  const stateCount = normalized.frames.reduce((sum, frame) => sum + frame.states.length, 0);

  return {
    entityCount: entities.length,
    playerCount: players.length,
    playerSessionCount: playerSessions.length,
    reviewCaseCount: reviewCases.length,
    unitSessionCount,
    frameCount,
    eventCount,
    stateCount,
  };
}

function writeDebugViews(normalized, debugDir, options) {
  const meta = buildDebugMeta(normalized, options);
  const markers = {
    headerMarkers: normalized.header.initialMarkers,
  };
  const init = {
    frames: filterEventFrames(normalized.frames, (frame, event) => {
      return isDebugInitFrameEvent(frame.frameIndex, event);
    }),
  };
  const main = {
    frames: filterEventFrames(normalized.frames, (frame) => frame.frameIndex >= 1),
  };

  const outputs = [];
  outputs.push(writeJson(path.join(debugDir, `${options.debugPrefix}.meta.json`), meta));
  outputs.push(writeJson(path.join(debugDir, `${options.debugPrefix}.markers.json`), markers));
  outputs.push(writeJson(path.join(debugDir, `${options.debugPrefix}.init.json`), init));
  outputs.push(writeJson(path.join(debugDir, `${options.debugPrefix}.main.json`), main));

  const stateChunks = buildStateChunks(normalized.frames, options.chunkSize);
  stateChunks.forEach((chunk) => {
    const filename = `${options.debugPrefix}.state.${chunk.startLabel}-${chunk.endLabel}.json`;
    outputs.push(writeJson(path.join(debugDir, filename), chunk.payload));
  });

  return outputs;
}

function buildDebugMeta(normalized, options) {
  const frames = normalized.frames;
  const firstFrame = frames[0] || null;
  const lastFrame = frames[frames.length - 1] || null;
  const counts = buildDebugStats(normalized);

  return {
    schemaVersion: normalized.schemaVersion,
    revision: normalized.revision,
    source: normalized.source,
    mapName: normalized.header.mapName,
    missionName: normalized.header.missionName,
    replayTimestamp: normalized.header.replayTimestamp,
    gameTime: normalized.header.gameTime,
    loggerVersion: normalized.header.loggerVersion,
    counts: {
      ...counts,
      stateChunkSize: options.chunkSize,
      stateChunks: Math.ceil(frames.length / options.chunkSize),
    },
    timeline: {
      firstFrameIndex: firstFrame ? firstFrame.frameIndex : null,
      firstFrameTimeSec: firstFrame ? firstFrame.timeSec : null,
      lastFrameIndex: lastFrame ? lastFrame.frameIndex : null,
      lastFrameTimeSec: lastFrame ? lastFrame.timeSec : null,
    },
  };
}

function filterEventFrames(frames, predicate) {
  const filtered = [];

  for (const frame of frames) {
    const events = Array.isArray(frame.events)
      ? frame.events.filter((event) => predicate(frame, event))
      : [];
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

function isDebugInitFrameEvent(frameIndex, event) {
  return frameIndex === 0 && isInitDebugEventId(event.eventId);
}

function isInitDebugEventId(eventId) {
  return eventId === 0 || eventId === 1 || eventId === 2 || eventId === 3;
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

function mapToSortedObject(map, getSortValue) {
  const entries = [...map.entries()].sort((left, right) => {
    const leftValue = getSortValue(left[1]);
    const rightValue = getSortValue(right[1]);
    return compareSortValues(leftValue, rightValue);
  });

  const output = {};
  for (const [key, value] of entries) {
    output[String(key)] = value;
  }
  return output;
}

function compareSortValues(left, right) {
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  return String(left).localeCompare(String(right));
}

function padNumber(value, width) {
  return String(value).padStart(width, "0");
}

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, data) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return filePath;
}

main();
