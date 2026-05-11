"use strict";

const replayState = {
  replay: null,
  frames: [],
  flatEvents: [],
  flatEventsById: new Map(),
  eventKinds: [],
  activeEventKinds: new Set(),
  eventFlagKinds: [],
  activeEventFlags: new Set(),
  eventFlagsById: new Map(),
  eventsByEntity: new Map(),
  eventsByPlayer: new Map(),
  eventsByFrameIndex: new Map(),
  players: [],
  units: [],
  playersById: new Map(),
  sideIds: [],
  activeSideId: "all",
  unitStatusKinds: ["connected", "disconnected", "inactive", "empty", "alive", "dead", "unconscious", "anomaly"],
  activeUnitStatuses: new Set(["connected", "disconnected", "inactive", "empty", "alive", "dead", "unconscious", "anomaly"]),
  unitSessionsByEntity: new Map(),
  identityEventsByEntity: new Map(),
  reviewCasesByEntity: new Map(),
  stateTimelineByEntity: new Map(),
  activeInspection: null,
  isPlaying: false,
  speed: 1,
  currentFrameIndex: 0,
  animationHandle: 0,
  lastTickMs: 0,
  frameCarryMs: 0,
  rawFiles: [],
  selectedRawFile: null,
  pipelineBusy: false,
  visibleEvents: [],
  visibleEventsByFrameIndex: new Map(),
  eventTimelineSignature: "",
  eventCardNodesById: new Map(),
  eventTimelineActiveFrameIndex: null,
  eventTimelineSelectedEventId: null,
  timelineMarkerNodesById: new Map(),
  timelineMarkerActiveFrameIndex: null,
};

const elements = {
  currentEventCount: document.getElementById("currentEventCount"),
  currentFrameEvents: document.getElementById("currentFrameEvents"),
  currentFrameValue: document.getElementById("currentFrameValue"),
  currentTimeValue: document.getElementById("currentTimeValue"),
  eventSummary: document.getElementById("eventSummary"),
  eventFilters: document.getElementById("eventFilters"),
  eventsTimeline: document.getElementById("eventsTimeline"),
  frameSlider: document.getElementById("frameSlider"),
  frameStateSummary: document.getElementById("frameStateSummary"),
  frameSummary: document.getElementById("frameSummary"),
  gameTimeValue: document.getElementById("gameTimeValue"),
  mapName: document.getElementById("mapName"),
  missionTitle: document.getElementById("missionTitle"),
  nextEventButton: document.getElementById("nextEventButton"),
  nextFrameButton: document.getElementById("nextFrameButton"),
  playPauseButton: document.getElementById("playPauseButton"),
  playerSummary: document.getElementById("playerSummary"),
  playersList: document.getElementById("playersList"),
  pipelineStatus: document.getElementById("pipelineStatus"),
  objectInspector: document.getElementById("objectInspector"),
  rawFileSelect: document.getElementById("rawFileSelect"),
  rawUploadInput: document.getElementById("rawUploadInput"),
  refreshRawButton: document.getElementById("refreshRawButton"),
  unitSideTabs: document.getElementById("unitSideTabs"),
  unitStateFilters: document.getElementById("unitStateFilters"),
  prevFrameButton: document.getElementById("prevFrameButton"),
  prevEventButton: document.getElementById("prevEventButton"),
  replayStamp: document.getElementById("replayStamp"),
  runPipelineButton: document.getElementById("runPipelineButton"),
  speedSelect: document.getElementById("speedSelect"),
  timelineMarkers: document.getElementById("timelineMarkers"),
  uploadRawButton: document.getElementById("uploadRawButton"),
};

main();

async function main() {
  bindControls();
  try {
    await refreshRawFiles();
    await loadReplay();
    render();
  } catch (error) {
    elements.missionTitle.textContent = "Failed to load replay";
    elements.mapName.textContent = "Load Error";
    elements.replayStamp.textContent = error.message;
    setPipelineStatus(error.message, "error");
    elements.currentFrameEvents.innerHTML = "";
    elements.currentFrameEvents.appendChild(createEmptyState(error.message));
  }
}

function bindControls() {
  elements.playPauseButton.addEventListener("click", togglePlayback);
  elements.prevFrameButton.addEventListener("click", () => stepFrame(-1));
  elements.nextFrameButton.addEventListener("click", () => stepFrame(1));
  elements.prevEventButton.addEventListener("click", () => stepToEventFrame(-1));
  elements.nextEventButton.addEventListener("click", () => stepToEventFrame(1));
  elements.frameSlider.addEventListener("input", (event) => {
    const frameIndex = Number(event.target.value);
    setCurrentFrame(frameIndex);
    pausePlayback();
  });
  elements.speedSelect.addEventListener("change", (event) => {
    replayState.speed = Number(event.target.value);
  });
  elements.rawFileSelect.addEventListener("change", (event) => {
    replayState.selectedRawFile = event.target.value || null;
    updatePipelineControls();
  });
  elements.refreshRawButton.addEventListener("click", () => {
    void refreshRawFiles();
  });
  elements.runPipelineButton.addEventListener("click", () => {
    void runPipelineFromUi();
  });
  elements.uploadRawButton.addEventListener("click", () => {
    void uploadSelectedRawFile();
  });

  window.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      return;
    }

    if (event.code === "Space") {
      event.preventDefault();
      togglePlayback();
    }

    if (event.code === "ArrowLeft") {
      event.preventDefault();
      pausePlayback();
      stepFrame(-1);
    }

    if (event.code === "ArrowRight") {
      event.preventDefault();
      pausePlayback();
      stepFrame(1);
    }
  });
}

async function loadReplay() {
  const response = await fetch("/data/replay.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load replay: ${response.status}`);
  }

  const replay = await response.json();
  replayState.replay = replay;
  replayState.frames = Array.isArray(replay.frames) ? replay.frames : [];
  replayState.flatEvents = flattenEvents(replayState.frames);
  replayState.flatEventsById = new Map(replayState.flatEvents.map((event) => [event.id, event]));
  replayState.eventKinds = [...new Set(replayState.flatEvents.map((event) => event.kind).filter(Boolean))].sort();
  replayState.activeEventKinds = new Set(replayState.eventKinds);
  replayState.eventFlagsById = buildEventFlagsIndex(replayState.flatEvents);
  replayState.eventFlagKinds = collectEventFlagKinds(replayState.flatEvents);
  replayState.activeEventFlags = new Set(replayState.eventFlagKinds);
  replayState.eventsByEntity = buildEventEntityIndex(replayState.flatEvents);
  replayState.eventsByPlayer = buildEventPlayerIndex(replayState.flatEvents);
  replayState.eventsByFrameIndex = buildEventFrameIndex(replayState.flatEvents);
  replayState.players = buildPlayerIndex(replay);
  replayState.playersById = new Map(replayState.players.map((player) => [String(player.playerId), player]));
  replayState.units = buildUnitIndex(replay);
  replayState.sideIds = [...new Set(replayState.units.map((unit) => String(unit.sideId ?? "x")))].sort(compareSideIds);
  replayState.unitSessionsByEntity = buildUnitSessionIndex(replayState.players);
  replayState.identityEventsByEntity = buildIdentityEventIndex(replayState.flatEvents);
  replayState.reviewCasesByEntity = buildReviewCaseIndex(replay.reviewCases || {});
  replayState.stateTimelineByEntity = buildStateTimelineIndex(replayState.frames);
  replayState.visibleEvents = [];
  replayState.visibleEventsByFrameIndex = new Map();
  replayState.eventTimelineSignature = "";
  replayState.eventCardNodesById = new Map();
  replayState.eventTimelineActiveFrameIndex = null;
  replayState.eventTimelineSelectedEventId = null;
  replayState.timelineMarkerNodesById = new Map();
  replayState.timelineMarkerActiveFrameIndex = null;

  elements.frameSlider.min = "0";
  elements.frameSlider.max = String(Math.max(0, replayState.frames.length - 1));
  elements.speedSelect.value = "1";
  replayState.speed = 1;
  renderEventFilters();
  renderUnitSideTabs();
  renderUnitStateFilters();
  renderTimelineMarkers();
  updatePipelineControls();
}

async function refreshRawFiles(preferredFile = null) {
  setPipelineStatus("Loading raw file list…", "loading");
  const response = await fetch("/api/raw-files", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load raw files: ${response.status}`);
  }

  const payload = await response.json();
  replayState.rawFiles = Array.isArray(payload.files) ? payload.files : [];
  replayState.selectedRawFile =
    preferredFile && replayState.rawFiles.includes(preferredFile)
      ? preferredFile
      : payload.selectedFile || replayState.rawFiles[0] || null;

  renderRawFileOptions();

  if (replayState.selectedRawFile) {
    setPipelineStatus("", "ready");
  } else {
    setPipelineStatus("No files found in raw", "warning");
  }
}

function renderRawFileOptions() {
  elements.rawFileSelect.innerHTML = "";

  if (replayState.rawFiles.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No raw files";
    elements.rawFileSelect.appendChild(option);
    elements.rawFileSelect.value = "";
    updatePipelineControls();
    return;
  }

  for (const fileName of replayState.rawFiles) {
    const option = document.createElement("option");
    option.value = fileName;
    option.textContent = fileName;
    elements.rawFileSelect.appendChild(option);
  }

  elements.rawFileSelect.value = replayState.selectedRawFile || replayState.rawFiles[0];
  updatePipelineControls();
}

async function runPipelineFromUi() {
  if (!replayState.selectedRawFile || replayState.pipelineBusy) {
    return;
  }

  setPipelineBusy(true);
  setPipelineStatus(`Running parse + normalize for ${replayState.selectedRawFile}…`, "loading");

  try {
    const response = await fetch("/api/run-pipeline", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        rawFile: replayState.selectedRawFile,
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || `Pipeline failed: ${response.status}`);
    }

    await refreshRawFiles(payload.rawFile || replayState.selectedRawFile);
    await loadReplay();
    render();
    setPipelineStatus(`Replay rebuilt from ${payload.rawFile}`, "success");
  } catch (error) {
    setPipelineStatus(error.message, "error");
  } finally {
    setPipelineBusy(false);
  }
}

async function uploadSelectedRawFile() {
  if (replayState.pipelineBusy) {
    return;
  }

  const file = elements.rawUploadInput.files?.[0] || null;
  if (!file) {
    setPipelineStatus("Select a file to upload first", "warning");
    return;
  }

  setPipelineBusy(true);
  setPipelineStatus(`Saving ${file.name} to raw…`, "loading");

  try {
    const content = await file.text();
    const response = await fetch("/api/upload-raw", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        filename: file.name,
        content,
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || `Upload failed: ${response.status}`);
    }

    elements.rawUploadInput.value = "";
    await refreshRawFiles(payload.file || file.name);
    setPipelineStatus(`Saved ${payload.file} to raw`, "success");
  } catch (error) {
    setPipelineStatus(error.message, "error");
  } finally {
    setPipelineBusy(false);
  }
}

function setPipelineBusy(isBusy) {
  replayState.pipelineBusy = isBusy;
  updatePipelineControls();
}

function updatePipelineControls() {
  const hasSelection = Boolean(replayState.selectedRawFile);
  elements.rawFileSelect.disabled = replayState.pipelineBusy || replayState.rawFiles.length === 0;
  elements.refreshRawButton.disabled = replayState.pipelineBusy;
  elements.runPipelineButton.disabled = replayState.pipelineBusy || !hasSelection;
  elements.uploadRawButton.disabled = replayState.pipelineBusy;
}

function setPipelineStatus(text, kind = "ready") {
  if (!elements.pipelineStatus) {
    return;
  }
  elements.pipelineStatus.textContent = text || "";
  elements.pipelineStatus.dataset.kind = kind;
}

function flattenEvents(frames) {
  const result = [];

  for (const frame of frames) {
    const frameEvents = Array.isArray(frame.events) ? frame.events : [];
    for (const event of frameEvents) {
      result.push({
        ...event,
        frameIndex: frame.frameIndex,
        timeSec: frame.timeSec,
      });
    }
  }

  return result;
}

function buildPlayerIndex(replay) {
  const playersMap = replay.players || {};
  const sessionsMap = replay.playerSessions || {};
  const players = [];

  for (const playerId of Object.keys(playersMap)) {
    const player = playersMap[playerId];
    const session = sessionsMap[playerId] || sessionsMap[`ps-${playerId}-0`] || findSessionByPlayerId(sessionsMap, playerId);

    players.push({
      playerId,
      displayName: player.displayName || playerId,
      session,
    });
  }

  players.sort((left, right) => left.displayName.localeCompare(right.displayName, "ru"));
  return players;
}

function buildUnitIndex(replay) {
  const entities = Object.values(replay.entities || {});
  return entities
    .filter((entity) => entity?.kind === "unit")
    .sort((left, right) => {
      const leftSpawn = Number.isFinite(left.spawnFrameIndex) ? left.spawnFrameIndex : Number.MAX_SAFE_INTEGER;
      const rightSpawn = Number.isFinite(right.spawnFrameIndex) ? right.spawnFrameIndex : Number.MAX_SAFE_INTEGER;
      if (leftSpawn !== rightSpawn) {
        return leftSpawn - rightSpawn;
      }
      return Number(left.entityId) - Number(right.entityId);
    });
}

function buildUnitSessionIndex(players) {
  const sessionsByEntity = new Map();

  for (const player of players) {
    const unitSessions = Array.isArray(player.session?.unitSessions) ? player.session.unitSessions : [];
    for (const unitSession of unitSessions) {
      const entityId = String(unitSession.entityId);
      const list = sessionsByEntity.get(entityId) || [];
      list.push({
        player,
        playerSession: player.session,
        unitSession,
      });
      sessionsByEntity.set(entityId, list);
    }
  }

  for (const list of sessionsByEntity.values()) {
    list.sort((left, right) => left.unitSession.startFrameIndex - right.unitSession.startFrameIndex);
  }

  return sessionsByEntity;
}

function buildIdentityEventIndex(flatEvents) {
  const eventsByEntity = new Map();

  for (const event of flatEvents) {
    if (event.kind !== "identityChanged" || !Number.isFinite(event.entityId)) {
      continue;
    }

    const entityId = String(event.entityId);
    const list = eventsByEntity.get(entityId) || [];
    list.push(event);
    eventsByEntity.set(entityId, list);
  }

  return eventsByEntity;
}

function buildEventEntityIndex(flatEvents) {
  const eventsByEntity = new Map();

  for (const event of flatEvents) {
    const entityIds = [
      event.entityId,
      event.killerEntityId,
      event.victimEntityId,
      event.sourceEntityId,
      event.targetEntityId,
      event.fromEntityId,
      event.toEntityId,
    ];
    const seen = new Set();

    for (const entityId of entityIds) {
      if (entityId === null || entityId === undefined || entityId === "") {
        continue;
      }
      const key = String(entityId);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      const list = eventsByEntity.get(key) || [];
      list.push(event);
      eventsByEntity.set(key, list);
    }
  }

  return eventsByEntity;
}

function buildEventPlayerIndex(flatEvents) {
  const eventsByPlayer = new Map();

  for (const event of flatEvents) {
    const playerIds = [
      event.playerId,
      event.killerPlayerId,
      event.victimPlayerId,
      event.sourcePlayerId,
      event.targetPlayerId,
    ];
    const seen = new Set();

    for (const playerId of playerIds) {
      if (playerId === null || playerId === undefined || playerId === "") {
        continue;
      }
      const key = String(playerId);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      const list = eventsByPlayer.get(key) || [];
      list.push(event);
      eventsByPlayer.set(key, list);
    }
  }

  return eventsByPlayer;
}

function buildEventFrameIndex(flatEvents) {
  const eventsByFrame = new Map();

  for (const event of flatEvents) {
    const key = Number(event.frameIndex);
    const list = eventsByFrame.get(key) || [];
    list.push(event);
    eventsByFrame.set(key, list);
  }

  return eventsByFrame;
}

function buildReviewCaseIndex(reviewCases) {
  const casesByEntity = new Map();

  for (const reviewCase of Object.values(reviewCases)) {
    const entityId = String(reviewCase.entityId);
    const list = casesByEntity.get(entityId) || [];
    list.push(reviewCase);
    casesByEntity.set(entityId, list);
  }

  for (const list of casesByEntity.values()) {
    list.sort((left, right) => left.firstFrameIndex - right.firstFrameIndex);
  }

  return casesByEntity;
}

function buildStateTimelineIndex(frames) {
  const statesByEntity = new Map();

  for (const frame of frames) {
    const states = Array.isArray(frame.states) ? frame.states : [];
    for (const state of states) {
      const entityId = String(state.entityId);
      const list = statesByEntity.get(entityId) || [];
      list.push({
        frameIndex: frame.frameIndex,
        state,
      });
      statesByEntity.set(entityId, list);
    }
  }

  return statesByEntity;
}

function findSessionByPlayerId(sessionsMap, playerId) {
  return Object.values(sessionsMap).find((session) => session.playerId === playerId) || null;
}

function togglePlayback() {
  if (replayState.isPlaying) {
    pausePlayback();
  } else {
    startPlayback();
  }
}

function startPlayback() {
  if (!replayState.frames.length) {
    return;
  }

  replayState.isPlaying = true;
  replayState.lastTickMs = 0;
  replayState.frameCarryMs = 0;
  elements.playPauseButton.textContent = "Pause";
  replayState.animationHandle = requestAnimationFrame(playbackTick);
}

function pausePlayback() {
  replayState.isPlaying = false;
  elements.playPauseButton.textContent = "Play";
  if (replayState.animationHandle) {
    cancelAnimationFrame(replayState.animationHandle);
    replayState.animationHandle = 0;
  }
}

function playbackTick(timestampMs) {
  if (!replayState.isPlaying) {
    return;
  }

  if (!replayState.lastTickMs) {
    replayState.lastTickMs = timestampMs;
  }

  const deltaMs = timestampMs - replayState.lastTickMs;
  replayState.lastTickMs = timestampMs;
  replayState.frameCarryMs += deltaMs * replayState.speed;

  while (replayState.frameCarryMs > 0 && replayState.currentFrameIndex < replayState.frames.length - 1) {
    const currentFrame = replayState.frames[replayState.currentFrameIndex];
    const nextFrame = replayState.frames[replayState.currentFrameIndex + 1];
    const frameDurationMs = Math.max(40, (nextFrame.timeSec - currentFrame.timeSec) * 1000);

    if (replayState.frameCarryMs < frameDurationMs) {
      break;
    }

    replayState.frameCarryMs -= frameDurationMs;
    replayState.currentFrameIndex += 1;
  }

  if (replayState.currentFrameIndex >= replayState.frames.length - 1) {
    pausePlayback();
  }

  render();
  replayState.animationHandle = requestAnimationFrame(playbackTick);
}

function stepFrame(direction) {
  const nextFrameIndex = clamp(
    replayState.currentFrameIndex + direction,
    0,
    Math.max(0, replayState.frames.length - 1),
  );
  setCurrentFrame(nextFrameIndex);
}

function stepToEventFrame(direction) {
  pausePlayback();

  const startIndex = replayState.currentFrameIndex + direction;
  const step = direction < 0 ? -1 : 1;

  for (let frameIndex = startIndex; frameIndex >= 0 && frameIndex < replayState.frames.length; frameIndex += step) {
    const frame = replayState.frames[frameIndex];
    if (Array.isArray(frame?.events) && frame.events.length > 0) {
      setCurrentFrame(frameIndex);
      return;
    }
  }
}

function setCurrentFrame(frameIndex) {
  replayState.currentFrameIndex = clamp(
    frameIndex,
    0,
    Math.max(0, replayState.frames.length - 1),
  );
  render();
}

function render() {
  const replay = replayState.replay;
  if (!replay) {
    return;
  }

  const frame = replayState.frames[replayState.currentFrameIndex];
  if (!frame) {
    return;
  }

  const header = replay.header || {};

  elements.missionTitle.textContent = header.missionName || "Replay";
  elements.mapName.textContent = header.mapName || "Unknown Map";
  elements.replayStamp.textContent = header.replayTimestamp || "No Timestamp";
  elements.currentFrameValue.textContent = String(frame.frameIndex);
  elements.currentTimeValue.textContent = formatReplayTime(frame.timeSec);
  elements.gameTimeValue.textContent = formatGameClock(header.gameTime, frame.timeSec);
  elements.currentEventCount.textContent = String((frame.events || []).length);
  elements.frameSummary.textContent = `Frame ${frame.frameIndex} / ${replayState.frames.length - 1}`;
  elements.frameSlider.value = String(replayState.currentFrameIndex);

  renderPlayers(frame);
  renderCurrentFrameEvents(frame);
  renderFrameStateSummary(frame);
  renderObjectInspector(frame);
  renderEventTimeline(frame.frameIndex);
  renderTimelineMarkers(frame.frameIndex);
}

function renderPlayers(frame) {
  const sides = new Map();

  for (const entity of replayState.units) {
    const unitView = buildUnitView(entity, frame.frameIndex);
    if (!unitView.visible) {
      continue;
    }

    if (replayState.activeSideId !== "all" && String(entity?.sideId ?? "x") !== replayState.activeSideId) {
      continue;
    }

    if (!matchesUnitStatusFilter(unitView.statuses)) {
      continue;
    }

    const sideId = entity?.sideId ?? "x";
    const groupName = entity?.group || "No Group";
    const sideBucket = sides.get(sideId) || new Map();
    const list = sideBucket.get(groupName) || [];

    list.push({
      entity,
      unitView,
    });

    sideBucket.set(groupName, list);
    sides.set(sideId, sideBucket);
  }

  const visibleCount = [...sides.values()].reduce((sum, groups) => {
    return sum + [...groups.values()].reduce((groupSum, members) => groupSum + members.length, 0);
  }, 0);

  elements.playerSummary.textContent = `${visibleCount} / ${replayState.units.length} units • ${replayState.players.length} players`;
  elements.playersList.innerHTML = "";
  const sideEntries = [...sides.entries()].sort((left, right) => compareSideIds(left[0], right[0]));

  if (sideEntries.length === 0) {
    elements.playersList.appendChild(createEmptyState("No units match the selected filters."));
    return;
  }

  for (const [sideId, groups] of sideEntries) {
    const sideSection = document.createElement("section");
    sideSection.className = `side-section side-${sideId}`;

    const sideTitle = document.createElement("h3");
    sideTitle.className = "side-section__title";
    sideTitle.textContent = formatSideName(sideId);
    sideSection.appendChild(sideTitle);

    const groupEntries = [...groups.entries()].sort((left, right) => left[0].localeCompare(right[0], "ru"));
    for (const [groupName, members] of groupEntries) {
      const group = document.createElement("section");
      group.className = "player-group";

      const title = document.createElement("h4");
      title.className = "player-group__title";
      title.textContent = groupName;
      group.appendChild(title);

      members
        .sort((left, right) => {
          return compareEntitiesByCreation(left.entity, right.entity);
        })
        .forEach((member) => group.appendChild(createPlayerCard(member)));

      sideSection.appendChild(group);
    }

    elements.playersList.appendChild(sideSection);
  }
}

function createPlayerCard(member) {
  const card = document.createElement("article");
  card.className = `player-card side-${member.entity?.sideId ?? "x"}`;
  if (member.unitView.hasAnomaly) {
    card.classList.add("player-card--anomaly");
  }
  if (isInspectionActive("entity", member.entity?.entityId)) {
    card.classList.add("is-selected");
  }
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.addEventListener("click", () => {
    setInspection({
      type: "entity",
      entityId: member.entity.entityId,
    });
  });
  card.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setInspection({
        type: "entity",
        entityId: member.entity.entityId,
      });
    }
  });

  const row = document.createElement("div");
  row.className = "player-card__row";

  const name = document.createElement("div");
  name.className = "player-card__name";
  if (member.unitView.displayKind === "empty") {
    name.classList.add("player-card__name--empty");
  }
  name.textContent = member.unitView.displayName;
  row.appendChild(name);

  const entityLabel = document.createElement("div");
  entityLabel.className = "panel__hint";
  entityLabel.textContent = member.entity ? `#${member.entity.entityId}` : "no entity";
  row.appendChild(entityLabel);
  card.appendChild(row);

  const slot = document.createElement("div");
  slot.className = "player-card__slot";
  slot.textContent = member.entity?.slot || "No Slot";
  card.appendChild(slot);

  const badges = document.createElement("div");
  badges.className = "player-card__badges";
  for (const badge of member.unitView.badges) {
    badges.appendChild(makeBadge(badge.label, badgeClassForStatus(badge.kind)));
  }
  card.appendChild(badges);

  return card;
}

function renderUnitSideTabs() {
  elements.unitSideTabs.innerHTML = "";

  const allButton = createUnitSideTab("all", "All Sides", replayState.units.length);
  allButton.classList.add("unit-side-tab--all");
  elements.unitSideTabs.appendChild(allButton);

  for (const sideId of replayState.sideIds) {
    const sideUnits = replayState.units.filter((unit) => String(unit.sideId ?? "x") === sideId).length;
    elements.unitSideTabs.appendChild(createUnitSideTab(sideId, formatSideName(sideId), sideUnits));
  }
}

function createUnitSideTab(sideId, label, count) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "unit-side-tab";
  if (replayState.activeSideId === sideId) {
    button.classList.add("is-active");
  }
  button.textContent = `${label} (${count})`;
  button.addEventListener("click", () => {
    replayState.activeSideId = sideId;
    renderUnitSideTabs();
    renderPlayers(replayState.frames[replayState.currentFrameIndex]);
  });
  return button;
}

function renderUnitStateFilters() {
  elements.unitStateFilters.innerHTML = "";

  for (const kind of replayState.unitStatusKinds) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter-chip";
    if (replayState.activeUnitStatuses.has(kind)) {
      button.classList.add("is-active");
    }
    button.textContent = formatUnitStatusLabel(kind);
    button.addEventListener("click", () => {
      if (replayState.activeUnitStatuses.has(kind)) {
        replayState.activeUnitStatuses.delete(kind);
        button.classList.remove("is-active");
      } else {
        replayState.activeUnitStatuses.add(kind);
        button.classList.add("is-active");
      }
      renderPlayers(replayState.frames[replayState.currentFrameIndex]);
    });
    elements.unitStateFilters.appendChild(button);
  }
}

function buildUnitView(entity, frameIndex) {
  const entityId = String(entity.entityId);
  const currentOccupancy = findCurrentOccupancyForEntity(frameIndex, entity.entityId);
  const lastOccupancy = findLastOccupancyForEntity(frameIndex, entity.entityId);
  const latestState = getLatestStateForEntity(frameIndex, entity.entityId);
  const activeReviewCase = findActiveReviewCaseForEntity(frameIndex, entity.entityId);
  const latestIdentityEvent = findLatestIdentityEventForEntity(frameIndex, entity.entityId);
  const lifeState = latestState?.lifeState || "alive";
  const statuses = new Set();

  let displayName = "Empty";
  let displayKind = "empty";

  if (currentOccupancy) {
    displayName = currentOccupancy.player.displayName;
    displayKind = "player";
    const presence = getPresenceForFrame(currentOccupancy.unitSession, frameIndex);
    statuses.add(presence === "disconnected_owned" ? "disconnected" : "connected");
  } else if (lastOccupancy) {
    displayName = lastOccupancy.player.displayName;
    displayKind = "last-player";
    statuses.add("inactive");
  } else if (latestIdentityEvent) {
    displayName = cleanupDisplayName(latestIdentityEvent.newName) || cleanupDisplayName(latestIdentityEvent.oldName) || "Anomaly";
    displayKind = "anomaly";
    statuses.add("anomaly");
  } else {
    statuses.add("empty");
  }

  if (activeReviewCase) {
    statuses.add("anomaly");
  }
  if (lifeState === "dead") {
    statuses.add("dead");
  } else if (lifeState === "unconscious") {
    statuses.add("unconscious");
  } else {
    statuses.add("alive");
  }

  const badges = buildUnitBadges(statuses, lifeState, activeReviewCase);
  const visible = isUnitVisible(entity, frameIndex, lifeState);

  return {
    visible,
    displayName,
    displayKind,
    lifeState,
    statuses,
    badges,
    hasAnomaly: statuses.has("anomaly"),
  };
}

function buildUnitBadges(statuses, lifeState, activeReviewCase) {
  const badges = [];

  if (statuses.has("anomaly")) {
    badges.push({
      label: activeReviewCase ? `anomaly: ${activeReviewCase.kind}` : "anomaly",
      kind: "anomaly",
    });
  }

  if (statuses.has("connected")) {
    badges.push({ label: "connected", kind: "connected" });
  } else if (statuses.has("disconnected")) {
    badges.push({ label: "disconnected", kind: "disconnected" });
  } else if (statuses.has("inactive")) {
    badges.push({ label: "inactive", kind: "inactive" });
  } else if (statuses.has("empty")) {
    badges.push({ label: "empty", kind: "empty" });
  }

  badges.push({ label: lifeState || "alive", kind: lifeState || "alive" });

  return badges;
}

function matchesUnitStatusFilter(statuses) {
  for (const status of statuses) {
    if (replayState.activeUnitStatuses.has(status)) {
      return true;
    }
  }
  return false;
}

function buildEntityInspector(entity, frameIndex) {
  const container = document.createElement("div");
  container.className = "object-card";

  const title = document.createElement("div");
  title.className = "object-card__title";
  title.textContent = `Entity #${entity.entityId}`;
  container.appendChild(title);

  const unitView = buildUnitView(entity, frameIndex);
  const currentOccupancy = findCurrentOccupancyForEntity(frameIndex, entity.entityId);
  const lastOccupancy = findLastOccupancyForEntity(frameIndex, entity.entityId);
  const latestState = getLatestStateForEntity(frameIndex, entity.entityId);
  const latestIdentityEvent = findLatestIdentityEventForEntity(frameIndex, entity.entityId);
  const activeReviewCase = findActiveReviewCaseForEntity(frameIndex, entity.entityId);
  const entitySessions = getUnitSessionsForEntity(entity.entityId);
  const relatedEvents = groupInspectorEvents(getEventsForEntity(entity.entityId)).reverse();

  appendInspectorRow(container, "Name", unitView.displayName);
  appendInspectorRow(container, "Side", formatSideName(entity.sideId));
  appendInspectorRow(container, "Group", entity.group || "No Group");
  appendInspectorRow(container, "Slot", entity.slot || "No Slot");
  appendInspectorRow(container, "Class", entity.className || "unknown");
  appendInspectorRow(container, "Spawn", String(entity.spawnFrameIndex ?? 0));
  appendInspectorRow(container, "Despawn", String(entity.despawnFrameIndex ?? "-"));
  appendInspectorRow(container, "Statuses", [...unitView.statuses].join(", "));
  appendInspectorRow(container, "Life State", latestState?.lifeState || "alive");
  appendInspectorRow(container, "Player", currentOccupancy?.player.displayName || lastOccupancy?.player.displayName || "None");
  appendInspectorRow(container, "Position", formatStatePosition(latestState));
  appendInspectorRow(container, "Direction", latestState?.dir ?? "-");

  if (latestIdentityEvent) {
    appendInspectorRow(
      container,
      "Identity",
      `${cleanupDisplayName(latestIdentityEvent.oldName)} -> ${cleanupDisplayName(latestIdentityEvent.newName)}`,
    );
  }

  if (activeReviewCase) {
    appendInspectorRow(container, "Anomaly", `${activeReviewCase.kind} (${activeReviewCase.status})`);
  }

  if (currentOccupancy?.player || lastOccupancy?.player) {
    const playerButton = createInspectorLinkButton(
      currentOccupancy?.player?.displayName || lastOccupancy.player.displayName,
      {
        type: "player",
        playerId: currentOccupancy?.player?.playerId || lastOccupancy.player.playerId,
      },
    );
    appendInspectorNode(container, "Player", playerButton);
  }

  container.appendChild(buildInspectorSection("Entity Sessions", buildEntitySessionList(entitySessions)));
  container.appendChild(buildInspectorSection("Related Events", buildInspectorEventList(relatedEvents)));

  const rawBlock = document.createElement("pre");
  rawBlock.className = "object-card__raw";
  rawBlock.textContent = JSON.stringify(entity, null, 2);
  container.appendChild(rawBlock);

  return container;
}

function buildPlayerInspector(player, frameIndex) {
  const container = document.createElement("div");
  container.className = "object-card";

  const title = document.createElement("div");
  title.className = "object-card__title";
  title.textContent = player.displayName;
  container.appendChild(title);

  const activeUnitSession = getActiveUnitSession(player.session, frameIndex);
  const activeEntity = activeUnitSession
    ? replayState.replay.entities?.[String(activeUnitSession.entityId)] || null
    : null;
  const presence = activeUnitSession ? getPresenceForFrame(activeUnitSession, frameIndex) : "inactive";
  const relatedEvents = groupInspectorEvents(getEventsForPlayer(player.playerId)).reverse();

  appendInspectorRow(container, "Player ID", player.playerId);
  appendInspectorRow(container, "Status", presence);
  appendInspectorRow(container, "Entity", activeEntity ? `#${activeEntity.entityId}` : "None");
  appendInspectorRow(container, "Slot", activeEntity?.slot || "None");
  appendInspectorRow(container, "Unit Sessions", String(player.session?.unitSessions?.length || 0));

  if (activeEntity) {
    const entityButton = createInspectorLinkButton(`Entity #${activeEntity.entityId}`, {
      type: "entity",
      entityId: activeEntity.entityId,
    });
    appendInspectorNode(container, "Active Unit", entityButton);
  }

  container.appendChild(buildInspectorSection("Unit Sessions", buildPlayerSessionList(player.session?.unitSessions || [])));
  container.appendChild(buildInspectorSection("Related Events", buildInspectorEventList(relatedEvents)));

  const rawBlock = document.createElement("pre");
  rawBlock.className = "object-card__raw";
  rawBlock.textContent = JSON.stringify(
    {
      playerId: player.playerId,
      displayName: player.displayName,
      session: player.session,
    },
    null,
    2,
  );
  container.appendChild(rawBlock);

  return container;
}

function buildEventInspector(event) {
  const container = document.createElement("div");
  container.className = "object-card";

  const title = document.createElement("div");
  title.className = "object-card__title";
  title.textContent = formatEventTitle(event);
  container.appendChild(title);

  appendInspectorRow(container, "Event ID", event.id || "unknown");
  appendInspectorRow(container, "Kind", event.kind || "unknown");
  appendInspectorRow(container, "Source", event.source || "unknown");
  appendInspectorRow(container, "Raw eventId", event.eventId ?? "null");
  appendInspectorRow(container, "Frame", `F${event.frameIndex}`);
  appendInspectorRow(container, "Time", formatReplayTime(event.timeSec));
  appendInspectorRow(container, "Summary", formatEventMeta(event) || "-");

  const references = buildEventReferences(event);
  if (references.length) {
    const refs = document.createElement("div");
    refs.className = "inspector-link-list";
    for (const reference of references) {
      refs.appendChild(createInspectorLinkButton(reference.label, reference.target));
    }
    container.appendChild(buildInspectorSection("Related Objects", refs));
  }

  const rawBlock = document.createElement("pre");
  rawBlock.className = "object-card__raw";
  rawBlock.textContent = JSON.stringify(event, null, 2);
  container.appendChild(rawBlock);

  return container;
}

function appendInspectorRow(container, label, value) {
  const row = document.createElement("div");
  row.className = "object-card__row";

  const key = document.createElement("div");
  key.className = "object-card__key";
  key.textContent = label;
  row.appendChild(key);

  const text = document.createElement("div");
  text.className = "object-card__value";
  text.textContent = value;
  row.appendChild(text);

  container.appendChild(row);
}

function appendInspectorNode(container, label, node) {
  const row = document.createElement("div");
  row.className = "object-card__row";

  const key = document.createElement("div");
  key.className = "object-card__key";
  key.textContent = label;
  row.appendChild(key);

  const value = document.createElement("div");
  value.className = "object-card__value";
  value.appendChild(node);
  row.appendChild(value);

  container.appendChild(row);
}

function buildInspectorSection(titleText, contentNode) {
  const section = document.createElement("section");
  section.className = "object-section";

  const title = document.createElement("div");
  title.className = "object-section__title";
  title.textContent = titleText;
  section.appendChild(title);

  section.appendChild(contentNode);
  return section;
}

function buildEntitySessionList(entitySessions) {
  if (!entitySessions.length) {
    return createEmptyState("No related sessions.");
  }

  const list = document.createElement("div");
  list.className = "inspector-list";

  for (const item of entitySessions) {
    const row = document.createElement("div");
    row.className = "inspector-list__item";
    row.appendChild(
      createInspectorLinkButton(
        `${item.player.displayName} • ${item.unitSession.unitSessionId}`,
        { type: "player", playerId: item.player.playerId },
      ),
    );

    const meta = document.createElement("div");
    meta.className = "inspector-list__meta";
    meta.textContent =
      `F${item.unitSession.startFrameIndex}..${item.unitSession.endFrameIndex ?? "?"} • ${item.unitSession.endReason || "active"}`;
    row.appendChild(meta);
    list.appendChild(row);
  }

  return list;
}

function buildPlayerSessionList(unitSessions) {
  if (!unitSessions.length) {
    return createEmptyState("No unit sessions.");
  }

  const list = document.createElement("div");
  list.className = "inspector-list";

  for (const unitSession of unitSessions) {
    const row = document.createElement("div");
    row.className = "inspector-list__item";
    row.appendChild(
      createInspectorLinkButton(`Entity #${unitSession.entityId}`, {
        type: "entity",
        entityId: unitSession.entityId,
      }),
    );

    const meta = document.createElement("div");
    meta.className = "inspector-list__meta";
    const segmentSummary = (unitSession.segments || [])
      .map((segment) => `${segment.presence} F${segment.startFrameIndex}..${segment.endFrameIndex ?? "?"}`)
      .join(" | ");
    meta.textContent =
      `${unitSession.unitSessionId} • F${unitSession.startFrameIndex}..${unitSession.endFrameIndex ?? "?"} • ${unitSession.endReason || "active"}${segmentSummary ? ` • ${segmentSummary}` : ""}`;
    row.appendChild(meta);
    list.appendChild(row);
  }

  return list;
}

function buildInspectorEventList(events) {
  if (!events.length) {
    return createEmptyState("No related events.");
  }

  const list = document.createElement("div");
  list.className = "inspector-events";

  for (const event of events) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "inspector-event";
    button.addEventListener("click", () => {
      pausePlayback();
      setCurrentFrame(event.frameIndex);
      setInspection({
        type: "event",
        eventId: event.id,
      });
    });

    const time = document.createElement("div");
    time.className = "inspector-event__time";
    time.textContent = `${formatReplayTime(event.timeSec)} • F${event.frameIndex}`;
    button.appendChild(time);

    const title = document.createElement("div");
    title.className = "inspector-event__title";
    title.textContent = formatEventTitle(event);
    button.appendChild(title);

    const meta = document.createElement("div");
    meta.className = "inspector-event__meta";
    meta.textContent = formatEventMeta(event);
    button.appendChild(meta);

    list.appendChild(button);
  }

  return list;
}

function createInspectorLinkButton(label, target) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "inspector-link";
  button.textContent = label;
  button.addEventListener("click", () => setInspection(target));
  return button;
}

function renderCurrentFrameEvents(frame) {
  const frameEvents = Array.isArray(frame.events) ? frame.events : [];
  elements.currentFrameEvents.innerHTML = "";

  if (frameEvents.length === 0) {
    elements.currentFrameEvents.appendChild(createEmptyState("No events in this frame."));
    return;
  }

  for (const event of frameEvents) {
    const card = buildEventCard({
      ...event,
      frameIndex: frame.frameIndex,
      timeSec: frame.timeSec,
    });
    card.classList.add("is-active");
    elements.currentFrameEvents.appendChild(card);
  }
}

function renderObjectInspector(frame) {
  elements.objectInspector.innerHTML = "";

  if (!replayState.activeInspection) {
    elements.objectInspector.appendChild(createEmptyState("Click a unit, player, or event link."));
    return;
  }

  if (replayState.activeInspection.type === "entity") {
    const entity = replayState.replay.entities?.[String(replayState.activeInspection.entityId)] || null;
    if (!entity) {
      elements.objectInspector.appendChild(createEmptyState("Entity not found."));
      return;
    }
    elements.objectInspector.appendChild(buildEntityInspector(entity, frame.frameIndex));
    return;
  }

  if (replayState.activeInspection.type === "player") {
    const player = replayState.playersById.get(String(replayState.activeInspection.playerId)) || null;
    if (!player) {
      elements.objectInspector.appendChild(createEmptyState("Player not found."));
      return;
    }
    elements.objectInspector.appendChild(buildPlayerInspector(player, frame.frameIndex));
    return;
  }

  if (replayState.activeInspection.type === "event") {
    const event = replayState.flatEventsById.get(replayState.activeInspection.eventId) || null;
    if (!event) {
      elements.objectInspector.appendChild(createEmptyState("Event not found."));
      return;
    }
    elements.objectInspector.appendChild(buildEventInspector(event));
  }
}

function renderFrameStateSummary(frame) {
  const states = Array.isArray(frame.states) ? frame.states : [];
  const connectedCount = replayState.players.reduce((sum, player) => {
    const session = getActiveUnitSession(player.session, frame.frameIndex);
    if (!session) {
      return sum;
    }
    return sum + (getPresenceForFrame(session, frame.frameIndex) === "connected" ? 1 : 0);
  }, 0);

  const deadCount = states.filter((state) => state.lifeState === "dead").length;
  const unconsciousCount = states.filter((state) => state.lifeState === "unconscious").length;

  const grid = document.createElement("div");
  grid.className = "frame-state-grid";
  grid.appendChild(makeStateBox("States", String(states.length)));
  grid.appendChild(makeStateBox("Connected Players", String(connectedCount)));
  grid.appendChild(makeStateBox("Dead Entities", String(deadCount)));
  grid.appendChild(makeStateBox("Unconscious", String(unconsciousCount)));

  elements.frameStateSummary.innerHTML = "";
  elements.frameStateSummary.appendChild(grid);
}

function renderEventTimeline(activeFrameIndex) {
  ensureEventTimelineCache();
  elements.eventSummary.textContent = `${replayState.visibleEvents.length} / ${replayState.flatEvents.length} events`;
  updateEventTimelineFrameHighlight(activeFrameIndex);
  updateEventTimelineSelection();
}

function buildEventCard(event) {
  const template = document.getElementById("eventCardTemplate");
  const card = template.content.firstElementChild.cloneNode(true);
  card.addEventListener("click", () => {
    pausePlayback();
    setCurrentFrame(event.frameIndex);
    setInspection({
      type: "event",
      eventId: event.id,
    });
  });
  card.addEventListener("keydown", (eventKey) => {
    if (eventKey.key === "Enter" || eventKey.key === " ") {
      eventKey.preventDefault();
      pausePlayback();
      setCurrentFrame(event.frameIndex);
      setInspection({
        type: "event",
        eventId: event.id,
      });
    }
  });

  card.querySelector(".event-card__time").textContent =
    `${formatReplayTime(event.timeSec)} • F${event.frameIndex}`;
  card.querySelector(".event-card__title").textContent = formatEventTitle(event);
  card.querySelector(".event-card__meta").textContent = formatEventMeta(event);
  card.classList.add(`event-card--${sanitizeKind(event.kind)}`);

  if (isAnomalousEvent(event)) {
    card.classList.add("event-card--anomaly");
  }
  if (isFreezeEndEvent(event)) {
    card.classList.add("event-card--freeze-end");
  }
  if (isInspectionActive("event", event.id)) {
    card.classList.add("is-selected");
  }

  const references = buildEventReferences(event);
  if (references.length) {
    const refs = document.createElement("div");
    refs.className = "event-card__refs";
    for (const reference of references) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "event-ref";
      button.textContent = reference.label;
      button.addEventListener("click", (clickEvent) => {
        clickEvent.stopPropagation();
        setInspection(reference.target);
      });
      refs.appendChild(button);
    }
    card.appendChild(refs);
  }

  return card;
}

function formatEventTitle(event) {
  switch (event.kind) {
    case "message":
      return "Message";
    case "unitInitialized":
      return `Unit #${event.entityId} Created`;
    case "vehicleInitialized":
      return `Vehicle #${event.entityId} Created`;
    case "entityDespawned":
      return `Entity #${event.entityId} Despawned`;
    case "identityChanged":
      return `Identity Change • #${event.entityId}`;
    case "playerAssigned":
      return `Player Assigned • #${event.entityId}`;
    case "playerConnectionChanged":
      return `Player Connection • ${formatActorLabel(event.playerId, event.entityId)}`;
    case "playerSwitchedEntity":
      return `Player Switched Unit • ${getPlayerDisplayName(event.playerId)}`;
    case "kill":
      return `Kill • ${formatActorLabel(event.killerPlayerId, event.killerEntityId)} -> ${formatActorLabel(event.victimPlayerId, event.victimEntityId)}`;
    case "vehicleDestroyed":
      return `Vehicle Destroyed • ${formatActorLabel(event.killerPlayerId, event.killerEntityId)} -> #${event.victimEntityId}`;
    case "staticWeaponDestroyed":
      return `Static Weapon Destroyed • ${formatActorLabel(event.killerPlayerId, event.killerEntityId)} -> #${event.victimEntityId}`;
    case "hit":
      return `${event.__eventCount > 1 ? `Hit x${event.__eventCount}` : "Hit"} • ${formatActorLabel(event.sourcePlayerId, event.sourceEntityId)} -> ${formatActorLabel(event.targetPlayerId, event.targetEntityId)}`;
    case "action":
      return `${event.__eventCount > 1 ? `Action x${event.__eventCount}` : "Action"} • ${formatActorLabel(event.sourcePlayerId, event.sourceEntityId)} • ${event.action || "unknown"}`;
    case "markerChanged":
      return `Marker Changed • ${event.marker?.markerId || "marker"}`;
    default:
      return event.kind || "Event";
  }
}

function formatEventMeta(event) {
  switch (event.kind) {
    case "message":
      return event.message || "";
    case "identityChanged":
      return [
        `${event.oldName || "?"} -> ${event.newName || "?"}`,
        event.steamId64 ? `steam: ${event.steamId64}` : "steam: missing",
        event.resolution ? `resolution: ${formatCarrierStatus(event.resolution)}` : "",
      ]
        .filter(Boolean)
        .join(" • ");
    case "playerAssigned":
      return [event.displayName, event.playerId, `session: ${event.unitSessionId}`]
        .filter(Boolean)
        .join(" • ");
    case "entityDespawned":
      return [
        `#${event.entityId}`,
        event.entityKind || event.displayType || event.className || null,
        event.reason || null,
      ]
        .filter(Boolean)
        .join(" • ");
    case "playerConnectionChanged":
      return [getPlayerDisplayName(event.playerId), event.connection, `unit: #${event.entityId}`]
        .filter(Boolean)
        .join(" • ");
    case "playerSwitchedEntity":
      return `${getPlayerDisplayName(event.playerId)} • #${event.fromEntityId} -> #${event.toEntityId}`;
    case "kill":
      return [
        `${formatActorLabel(event.killerPlayerId, event.killerEntityId)} -> ${formatActorLabel(event.victimPlayerId, event.victimEntityId)}`,
        `weapon: ${event.weapon || "unknown"}`,
        formatAttribution(event.victimAttribution),
      ]
        .filter(Boolean)
        .join(" • ");
    case "vehicleDestroyed":
    case "staticWeaponDestroyed":
      return [
        `${formatActorLabel(event.killerPlayerId, event.killerEntityId)} -> #${event.victimEntityId}`,
        event.victimDisplayType || event.victimClassName || event.victimEntityKind || null,
        `weapon: ${event.weapon || "unknown"}`,
      ]
        .filter(Boolean)
        .join(" • ");
    case "hit":
      return [
        `${formatActorLabel(event.sourcePlayerId, event.sourceEntityId)} -> ${formatActorLabel(event.targetPlayerId, event.targetEntityId)}`,
        event.__eventCount > 1 ? `count: ${event.__eventCount}` : null,
        event.__eventCount > 1 ? `sum: ${formatGroupedValue(event.__valueSum)}` : `value: ${event.value ?? "?"}`,
        formatAttribution(event.targetAttribution),
      ]
        .filter(Boolean)
        .join(" • ");
    case "action":
      return [
        `${formatActorLabel(event.sourcePlayerId, event.sourceEntityId)} -> ${formatActorLabel(event.targetPlayerId, event.targetEntityId)}`,
        event.__eventCount > 1 ? `count: ${event.__eventCount}` : null,
        event.__eventCount > 1 ? `sum: ${formatGroupedValue(event.__valueSum)}` : `value: ${event.value ?? "?"}`,
        formatAttribution(event.targetAttribution),
      ]
        .filter(Boolean)
        .join(" • ");
    case "markerChanged":
      return event.marker?.text || event.marker?.markerId || "";
    default:
      return Object.entries(event)
        .filter(([key]) => !["id", "kind", "source", "eventId", "frameIndex", "timeSec"].includes(key))
        .slice(0, 4)
        .map(([key, value]) => `${key}: ${stringifyValue(value)}`)
        .join(" • ");
  }
}

function formatAttribution(attribution) {
  if (!attribution) {
    return "";
  }
  const suffix = formatCarrierDetailSuffix(attribution);
  if (attribution.statsCountable === false) {
    return `stats: blocked${suffix}`;
  }
  return suffix ? `stats: ok${suffix}` : `stats: ok`;
}

function isAnomalousEvent(event) {
  return (
    isAnomalousCarrier(event.resolution) ||
    isAnomalousCarrier(event.killerAttribution) ||
    isAnomalousCarrier(event.victimAttribution) ||
    isAnomalousCarrier(event.sourceAttribution) ||
    isAnomalousCarrier(event.targetAttribution)
  );
}

function isFreezeEndEvent(event) {
  return event.kind === "message" && typeof event.message === "string" && event.message.includes("Конец фризтайма");
}

function buildEventReferences(event) {
  const references = [];
  const seen = new Set();

  addEventReference(references, seen, "entity", event.entityId, `entity #${event.entityId}`);
  addEventReference(references, seen, "player", event.playerId, getPlayerDisplayName(event.playerId));

  addEventReference(references, seen, "entity", event.killerEntityId, `killer #${event.killerEntityId}`);
  addEventReference(references, seen, "player", event.killerPlayerId, getPlayerDisplayName(event.killerPlayerId));
  addEventReference(references, seen, "entity", event.victimEntityId, `victim #${event.victimEntityId}`);
  addEventReference(references, seen, "player", event.victimPlayerId, getPlayerDisplayName(event.victimPlayerId));

  addEventReference(references, seen, "entity", event.sourceEntityId, `source #${event.sourceEntityId}`);
  addEventReference(references, seen, "player", event.sourcePlayerId, getPlayerDisplayName(event.sourcePlayerId));
  addEventReference(references, seen, "entity", event.targetEntityId, `target #${event.targetEntityId}`);
  addEventReference(references, seen, "player", event.targetPlayerId, getPlayerDisplayName(event.targetPlayerId));

  addEventReference(references, seen, "entity", event.fromEntityId, `from #${event.fromEntityId}`);
  addEventReference(references, seen, "entity", event.toEntityId, `to #${event.toEntityId}`);

  return references;
}

function getUnitSessionsForEntity(entityId) {
  return replayState.unitSessionsByEntity.get(String(entityId)) || [];
}

function getEventsForEntity(entityId) {
  return replayState.eventsByEntity.get(String(entityId)) || [];
}

function getEventsForPlayer(playerId) {
  return replayState.eventsByPlayer.get(String(playerId)) || [];
}

function groupInspectorEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    return [];
  }

  const grouped = [];

  for (const event of events) {
    const key = getInspectorEventGroupKey(event);
    const previous = grouped[grouped.length - 1] || null;

    if (previous && previous.__groupKey === key) {
      previous.__eventCount += 1;
      if (typeof event.value === "number" && Number.isFinite(event.value)) {
        previous.__valueSum += event.value;
      }
      previous.id = event.id;
      previous.frameIndex = event.frameIndex;
      previous.timeSec = event.timeSec;
      previous.eventTime = event.eventTime ?? previous.eventTime;
      continue;
    }

    grouped.push({
      ...event,
      __groupKey: key,
      __eventCount: 1,
      __valueSum: typeof event.value === "number" && Number.isFinite(event.value) ? event.value : 0,
    });
  }

  return grouped;
}

function getInspectorEventGroupKey(event) {
  if (!event || !event.kind) {
    return `unknown:${event?.id || "?"}`;
  }

  switch (event.kind) {
    case "hit":
      return [
        event.kind,
        event.frameIndex,
        event.sourceEntityId,
        event.targetEntityId,
        event.weapon || "",
        event.damageSource || "",
        event.resolvedSourceId ?? "",
      ].join("|");
    case "action":
      return [
        event.kind,
        event.frameIndex,
        event.sourceEntityId,
        event.targetEntityId,
        event.action || "",
      ].join("|");
    default:
      return `${event.kind}:${event.id}`;
  }
}

function addEventReference(references, seen, type, value, label) {
  if (value === null || value === undefined || value === "") {
    return;
  }

  const key = `${type}:${value}`;
  if (seen.has(key)) {
    return;
  }
  seen.add(key);

  references.push({
    label,
    target: type === "entity"
      ? { type: "entity", entityId: value }
      : { type: "player", playerId: value },
  });
}

function renderEventFilters() {
  elements.eventFilters.innerHTML = "";

  elements.eventFilters.appendChild(
    createEventFilterGroup("Kinds", replayState.eventKinds, replayState.activeEventKinds, (kind) => kind),
  );

  if (replayState.eventFlagKinds.length > 0) {
    elements.eventFilters.appendChild(
      createEventFilterGroup("Flags", replayState.eventFlagKinds, replayState.activeEventFlags, formatEventFlagLabel),
    );
  }
}

function createEventFilterGroup(title, values, activeSet, labelFormatter) {
  const group = document.createElement("details");
  group.className = "filter-group";
  group.open = true;

  const heading = document.createElement("summary");
  heading.className = "filter-group__title";
  heading.textContent = title;
  group.appendChild(heading);

  const chips = document.createElement("div");
  chips.className = "filter-group__chips";

  for (const value of values) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter-chip";
    if (activeSet.has(value)) {
      button.classList.add("is-active");
    }
    button.textContent = labelFormatter(value);
    button.addEventListener("click", () => {
      if (activeSet.has(value)) {
        activeSet.delete(value);
        button.classList.remove("is-active");
      } else {
        activeSet.add(value);
        button.classList.add("is-active");
      }
      renderEventTimeline(replayState.frames[replayState.currentFrameIndex]?.frameIndex ?? 0);
    });
    chips.appendChild(button);
  }

  group.appendChild(chips);
  return group;
}

function collectEventFlagKinds(events) {
  const preferredOrder = [
    "anomaly",
    "blocked",
    "countable",
    "review",
    "posthumous",
    "cleanup",
    "freeze_end",
    "raw",
    "normalized",
  ];
  const available = new Set();

  for (const event of events) {
    for (const flag of getEventFlags(event)) {
      available.add(flag);
    }
  }

  return preferredOrder.filter((flag) => available.has(flag));
}

function getVisibleEventCountableFlags(event) {
  const flags = [];
  const carriers = [
    event.resolution,
    event.killerAttribution,
    event.victimAttribution,
    event.sourceAttribution,
    event.targetAttribution,
  ];

  for (const carrier of carriers) {
    if (!carrier) {
      continue;
    }
    if (carrier.statsCountable === true) {
      flags.push("countable");
    }
    if (carrier.statsCountable === false) {
      flags.push("blocked");
    }
    if (carrier.reviewCaseId) {
      flags.push("review");
    }
    if (carrier.reason === "posthumous") {
      flags.push("posthumous");
    }
    if (carrier.reason === "post_death_cleanup") {
      flags.push("cleanup");
    }
    if (isAnomalousCarrier(carrier)) {
      flags.push("anomaly");
    }
  }

  return flags;
}

function getEventFlags(event) {
  const cached = replayState.eventFlagsById.get(event.id);
  if (cached) {
    return cached;
  }

  const flags = new Set();

  if (event.source === "raw") {
    flags.add("raw");
  }
  if (event.source === "normalized") {
    flags.add("normalized");
  }
  if (isFreezeEndEvent(event)) {
    flags.add("freeze_end");
  }
  if (isAnomalousEvent(event)) {
    flags.add("anomaly");
  }

  for (const flag of getVisibleEventCountableFlags(event)) {
    flags.add(flag);
  }

  return [...flags];
}

function matchesEventFilters(event) {
  if (!replayState.activeEventKinds.has(event.kind)) {
    return false;
  }

  if (replayState.eventFlagKinds.length === 0) {
    return true;
  }

  const eventFlags = getEventFlags(event);
  if (eventFlags.length === 0) {
    return replayState.activeEventFlags.size === 0;
  }

  return eventFlags.some((flag) => replayState.activeEventFlags.has(flag));
}

function formatEventFlagLabel(flag) {
  switch (flag) {
    case "anomaly":
      return "Anomaly";
    case "blocked":
      return "Stats blocked";
    case "countable":
      return "Stats ok";
    case "review":
      return "Review";
    case "posthumous":
      return "Posthumous";
    case "cleanup":
      return "Cleanup";
    case "freeze_end":
      return "Freeze End";
    case "raw":
      return "Raw";
    case "normalized":
      return "Normalized";
    default:
      return flag;
  }
}

function formatCarrierStatus(carrier) {
  if (!carrier) {
    return "";
  }

  const parts = [carrier.status];
  if (carrier.reason) {
    parts.push(carrier.reason);
  }
  if (carrier.mode) {
    parts.push(carrier.mode);
  }
  return parts.filter(Boolean).join(" / ");
}

function formatCarrierDetailSuffix(carrier) {
  const detail = formatCarrierStatus(carrier);
  if (!detail || detail === "confirmed") {
    return "";
  }
  return ` (${detail})`;
}

function isAnomalousCarrier(carrier) {
  return Boolean(carrier && (carrier.status === "anomalous" || carrier.reviewCaseId));
}

function renderTimelineMarkers(activeFrameIndex = replayState.frames[replayState.currentFrameIndex]?.frameIndex ?? 0) {
  ensureTimelineMarkersBuilt();
  updateTimelineMarkerFrameHighlight(activeFrameIndex);
}

function ensureEventTimelineCache() {
  const signature = buildEventTimelineSignature();
  if (replayState.eventTimelineSignature === signature) {
    return;
  }

  replayState.eventTimelineSignature = signature;
  replayState.visibleEvents = replayState.flatEvents.filter(matchesEventFilters);
  replayState.visibleEventsByFrameIndex = buildEventFrameIndex(replayState.visibleEvents);
  replayState.eventCardNodesById = new Map();
  replayState.eventTimelineActiveFrameIndex = null;
  replayState.eventTimelineSelectedEventId = null;
  elements.eventsTimeline.innerHTML = "";

  if (replayState.visibleEvents.length === 0) {
    elements.eventsTimeline.appendChild(createEmptyState("No events found."));
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const event of replayState.visibleEvents) {
    const card = buildEventCard(event);
    replayState.eventCardNodesById.set(event.id, card);
    fragment.appendChild(card);
  }
  elements.eventsTimeline.appendChild(fragment);
}

function buildEventTimelineSignature() {
  return [
    [...replayState.activeEventKinds].sort().join("|"),
    [...replayState.activeEventFlags].sort().join("|"),
  ].join("::");
}

function updateEventTimelineFrameHighlight(activeFrameIndex) {
  if (replayState.eventTimelineActiveFrameIndex === activeFrameIndex) {
    return;
  }

  const previousEvents = replayState.visibleEventsByFrameIndex.get(replayState.eventTimelineActiveFrameIndex) || [];
  for (const event of previousEvents) {
    replayState.eventCardNodesById.get(event.id)?.classList.remove("is-active");
  }

  const currentEvents = replayState.visibleEventsByFrameIndex.get(activeFrameIndex) || [];
  for (const event of currentEvents) {
    replayState.eventCardNodesById.get(event.id)?.classList.add("is-active");
  }

  replayState.eventTimelineActiveFrameIndex = activeFrameIndex;
}

function updateEventTimelineSelection() {
  const selectedEventId = replayState.activeInspection?.type === "event"
    ? replayState.activeInspection.eventId
    : null;

  if (replayState.eventTimelineSelectedEventId === selectedEventId) {
    return;
  }

  if (replayState.eventTimelineSelectedEventId) {
    replayState.eventCardNodesById.get(replayState.eventTimelineSelectedEventId)?.classList.remove("is-selected");
  }
  if (selectedEventId) {
    replayState.eventCardNodesById.get(selectedEventId)?.classList.add("is-selected");
  }

  replayState.eventTimelineSelectedEventId = selectedEventId;
}

function ensureTimelineMarkersBuilt() {
  if (replayState.timelineMarkerNodesById.size === replayState.flatEvents.length) {
    return;
  }

  elements.timelineMarkers.innerHTML = "";
  replayState.timelineMarkerNodesById = new Map();
  replayState.timelineMarkerActiveFrameIndex = null;
  const maxFrameIndex = Math.max(1, replayState.frames.length - 1);
  const fragment = document.createDocumentFragment();

  for (const event of replayState.flatEvents) {
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = `timeline-marker timeline-marker--${sanitizeKind(event.kind)}`;
    if (isFreezeEndEvent(event)) {
      marker.classList.add("timeline-marker--freeze-end");
    }
    marker.style.left = `${(event.frameIndex / maxFrameIndex) * 100}%`;
    marker.title = `${formatReplayTime(event.timeSec)} • ${formatEventTitle(event)}`;
    marker.addEventListener("click", () => {
      pausePlayback();
      setCurrentFrame(event.frameIndex);
    });
    replayState.timelineMarkerNodesById.set(event.id, marker);
    fragment.appendChild(marker);
  }

  elements.timelineMarkers.appendChild(fragment);
}

function updateTimelineMarkerFrameHighlight(activeFrameIndex) {
  if (replayState.timelineMarkerActiveFrameIndex === activeFrameIndex) {
    return;
  }

  const previousEvents = replayState.eventsByFrameIndex.get(replayState.timelineMarkerActiveFrameIndex) || [];
  for (const event of previousEvents) {
    replayState.timelineMarkerNodesById.get(event.id)?.classList.remove("is-active");
  }

  const currentEvents = replayState.eventsByFrameIndex.get(activeFrameIndex) || [];
  for (const event of currentEvents) {
    replayState.timelineMarkerNodesById.get(event.id)?.classList.add("is-active");
  }

  replayState.timelineMarkerActiveFrameIndex = activeFrameIndex;
}

function getActiveUnitSession(playerSession, frameIndex) {
  if (!playerSession || !Array.isArray(playerSession.unitSessions)) {
    return null;
  }

  return (
    playerSession.unitSessions.find((unitSession) => {
      return frameIndex >= unitSession.startFrameIndex && frameIndex <= unitSession.endFrameIndex;
    }) || null
  );
}

function getPresenceForFrame(unitSession, frameIndex) {
  const segment = findCurrentByFrame(
    unitSession.segments || [],
    frameIndex,
    (item) => item.startFrameIndex,
    (item) => item.endFrameIndex ?? Number.MAX_SAFE_INTEGER,
  );

  return segment?.presence || "inactive";
}

function makeBadge(text, className) {
  const badge = document.createElement("span");
  badge.className = className ? `badge ${className}` : "badge";
  badge.textContent = text;
  return badge;
}

function findCurrentOccupancyForEntity(frameIndex, entityId) {
  const sessions = replayState.unitSessionsByEntity.get(String(entityId)) || [];
  return findCurrentByFrame(
    sessions,
    frameIndex,
    (item) => item.unitSession.startFrameIndex,
    (item) => item.unitSession.endFrameIndex ?? Number.MAX_SAFE_INTEGER,
  );
}

function findLastOccupancyForEntity(frameIndex, entityId) {
  const sessions = replayState.unitSessionsByEntity.get(String(entityId)) || [];
  return findLatestAtOrBeforeFrame(sessions, frameIndex, (item) => item.unitSession.startFrameIndex);
}

function findLatestIdentityEventForEntity(frameIndex, entityId) {
  const events = replayState.identityEventsByEntity.get(String(entityId)) || [];
  return findLatestAtOrBeforeFrame(events, frameIndex, (event) => event.frameIndex);
}

function findActiveReviewCaseForEntity(frameIndex, entityId) {
  const reviewCases = replayState.reviewCasesByEntity.get(String(entityId)) || [];
  return findCurrentByFrame(
    reviewCases,
    frameIndex,
    (reviewCase) => reviewCase.firstFrameIndex,
    (reviewCase) => Number.isFinite(reviewCase.resolvedFrameIndex)
      ? reviewCase.resolvedFrameIndex
      : Number.MAX_SAFE_INTEGER,
  );
}

function findStateForEntity(frame, entityId) {
  return (frame.states || []).find((state) => state.entityId === entityId) || null;
}

function getLatestStateForEntity(frameIndex, entityId) {
  const states = replayState.stateTimelineByEntity.get(String(entityId)) || [];
  const item = findLatestAtOrBeforeFrame(states, frameIndex, (stateEntry) => stateEntry.frameIndex);
  return item?.state || null;
}

function buildEventFlagsIndex(flatEvents) {
  const eventFlagsById = new Map();
  for (const event of flatEvents) {
    eventFlagsById.set(event.id, computeEventFlags(event));
  }
  return eventFlagsById;
}

function computeEventFlags(event) {
  const flags = new Set();

  if (event.source === "raw") {
    flags.add("raw");
  }
  if (event.source === "normalized") {
    flags.add("normalized");
  }
  if (isFreezeEndEvent(event)) {
    flags.add("freeze_end");
  }
  if (isAnomalousEvent(event)) {
    flags.add("anomaly");
  }

  for (const flag of getVisibleEventCountableFlags(event)) {
    flags.add(flag);
  }

  return [...flags];
}

function findLatestAtOrBeforeFrame(items, frameIndex, getStartFrame) {
  let low = 0;
  let high = items.length - 1;
  let result = null;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const item = items[middle];
    const startFrame = getStartFrame(item);

    if (startFrame <= frameIndex) {
      result = item;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return result;
}

function findCurrentByFrame(items, frameIndex, getStartFrame, getEndFrame) {
  const item = findLatestAtOrBeforeFrame(items, frameIndex, getStartFrame);
  if (!item) {
    return null;
  }

  return getEndFrame(item) >= frameIndex ? item : null;
}

function isUnitVisible(entity, frameIndex, lifeState) {
  if (frameIndex < (entity.spawnFrameIndex ?? 0)) {
    return false;
  }

  if (Number.isFinite(entity.despawnFrameIndex) && frameIndex > entity.despawnFrameIndex && lifeState !== "dead") {
    return false;
  }

  return true;
}

function badgeClassForStatus(status) {
  if (status === "connected") {
    return "badge--connected";
  }
  if (status === "disconnected") {
    return "badge--disconnected";
  }
  if (status === "empty" || status === "inactive") {
    return "badge--empty";
  }
  if (status === "dead") {
    return "badge--dead";
  }
  if (status === "unconscious") {
    return "badge--unconscious";
  }
  if (status === "anomaly") {
    return "badge--anomaly";
  }
  return "";
}

function makeStateBox(label, value) {
  const box = document.createElement("div");
  box.className = "frame-state-box";

  const boxLabel = document.createElement("div");
  boxLabel.className = "frame-state-box__label";
  boxLabel.textContent = label;
  box.appendChild(boxLabel);

  const boxValue = document.createElement("div");
  boxValue.className = "frame-state-box__value";
  boxValue.textContent = value;
  box.appendChild(boxValue);

  return box;
}

function createEmptyState(text) {
  const node = document.createElement("div");
  node.className = "empty-state";
  node.textContent = text;
  return node;
}

function formatReplayTime(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

function formatGroupedValue(value) {
  if (!Number.isFinite(value)) {
    return "?";
  }
  return value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

function formatGameClock(gameTime, replaySeconds) {
  if (!gameTime || !Number.isFinite(replaySeconds)) {
    return "--:--";
  }

  const totalMinutes = (gameTime.hour || 0) * 60 + (gameTime.minute || 0) + Math.floor(replaySeconds / 60);
  const hours = Math.floor((totalMinutes / 60) % 24);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function stringifyValue(value) {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

function formatUnitStatusLabel(status) {
  switch (status) {
    case "connected":
      return "connected";
    case "disconnected":
      return "disconnected";
    case "inactive":
      return "inactive";
    case "empty":
      return "empty";
    case "alive":
      return "alive";
    case "dead":
      return "dead";
    case "unconscious":
      return "unconscious";
    case "anomaly":
      return "anomaly";
    default:
      return status;
  }
}

function cleanupDisplayName(name) {
  return String(name || "").replace(/^\(бот\)\s*/u, "").trim();
}

function formatStatePosition(state) {
  if (!state) {
    return "-";
  }

  return `${formatNumber(state.x)}, ${formatNumber(state.y)}, ${formatNumber(state.z)}`;
}

function formatNumber(value) {
  if (!Number.isFinite(Number(value))) {
    return "?";
  }

  return Number(value).toFixed(1).replace(/\.0$/, "");
}

function getPlayerDisplayName(playerId) {
  if (playerId === null || playerId === undefined || playerId === "") {
    return null;
  }

  return replayState.playersById.get(String(playerId))?.displayName || String(playerId);
}

function formatActorLabel(playerId, entityId) {
  return getPlayerDisplayName(playerId) || `#${entityId ?? "?"}`;
}

function setInspection(target) {
  replayState.activeInspection = target;
  render();
}

function isInspectionActive(type, id) {
  if (!replayState.activeInspection) {
    return false;
  }

  if (replayState.activeInspection.type !== type) {
    return false;
  }

  if (type === "entity") {
    return String(replayState.activeInspection.entityId) === String(id);
  }

  if (type === "player") {
    return String(replayState.activeInspection.playerId) === String(id);
  }

  if (type === "event") {
    return String(replayState.activeInspection.eventId) === String(id);
  }

  return false;
}

function formatSideName(sideId) {
  switch (Number(sideId)) {
    case 0:
      return "BLUFOR";
    case 1:
      return "OPFOR";
    case 2:
      return "INDFOR";
    case 3:
      return "CIV";
    default:
      return "No Side";
  }
}

function compareSideIds(left, right) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const leftIsNumber = Number.isFinite(leftNumber);
  const rightIsNumber = Number.isFinite(rightNumber);

  if (leftIsNumber && rightIsNumber) {
    return leftNumber - rightNumber;
  }
  if (leftIsNumber) {
    return -1;
  }
  if (rightIsNumber) {
    return 1;
  }
  return String(left).localeCompare(String(right), "ru");
}

function sanitizeKind(kind) {
  return String(kind || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
}

function compareEntitiesByCreation(left, right) {
  const leftSpawn = Number.isFinite(left?.spawnFrameIndex) ? left.spawnFrameIndex : Number.MAX_SAFE_INTEGER;
  const rightSpawn = Number.isFinite(right?.spawnFrameIndex) ? right.spawnFrameIndex : Number.MAX_SAFE_INTEGER;
  if (leftSpawn !== rightSpawn) {
    return leftSpawn - rightSpawn;
  }
  return Number(left?.entityId || 0) - Number(right?.entityId || 0);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
