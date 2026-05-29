# TSG Stats and Replays

Utilities for parsing, normalizing, and viewing replay logs.

## Requirements

- Windows with PowerShell
- Node.js 20+ recommended
- 7-Zip or another tool that can extract `.7z`
- Mikero Tools or another PBO extraction tool

There is no `package.json` in this project, so `npm install` is not needed.

## Project Layout

```text
raw/         source replay logs
parsed/      parsed replay outputs
normalized/  normalized replay outputs
viewer/      web viewer frontend

parse-replay.js
normalize-replay.js
serve-viewer.js
```

## Local Run Workflow

1. Clone the repository.
2. Install the required tools:
   - Node.js
   - 7-Zip
   - Mikero Tools
3. Download the replay archive.
4. Extract the `.7z` archive.
5. Extract the `.pbo`.
6. Start the local viewer:

```powershell
node .\serve-viewer.js
```

7. Open:
   - [http://127.0.0.1:4173](http://127.0.0.1:4173)
8. In the UI:
   - click `Upload`
   - select the replay `log.txt` file
   - click `Save To Raw`
   - click `Build Replay`

After `Build Replay`, the pipeline runs:

```text
raw -> parsed -> normalized
```

and the viewer opens the latest normalized replay automatically.

## Manual CLI Workflow

If you want to run the pipeline without the UI:

```powershell
node .\parse-replay.js --input .\raw\<replay-file>.txt
node .\normalize-replay.js --input .\parsed\full\log.parsed.json
node .\serve-viewer.js
```

## Default Outputs

Parsed:

- `parsed/full/log.parsed.json`
- `parsed/debug/log.meta.json`
- `parsed/debug/log.markers.json`
- `parsed/debug/log.init.json`
- `parsed/debug/log.main.json`
- `parsed/debug/log.state.*.json`
- `parsed/debug/log.debug.json`

Normalized:

- `normalized/full/log.normalized.json`
- `normalized/debug/log.meta.json`
- `normalized/debug/log.init.json`
- `normalized/debug/log.main.json`
- `normalized/debug/log.state.*.json`
- `normalized/debug/log.normalized.debug.json`

## Notes

- `raw/log.txt` is the default input path if `--input` is not provided.
- `parse-replay.js --help` and `normalize-replay.js --help` show available CLI options.
- The viewer server is local-only and intended for local inspection.
