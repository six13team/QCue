# QCue -- Music/SE Player
[English](README.md) | [日本語](README.ja.md)

A browser-based music and sound effect (SE) cue player designed for stage performances and live events.  
Built with zero-build, dependency-free HTML, CSS, and Vanilla JavaScript, it runs locally using the Web Audio API and Web MIDI API.

## Features

### 1. Four Operation Modes
* **Show Mode (`show`)**
  * **Safety Lock:** While a standard pad is playing or paused, all other standard pads are locked to prevent accidental triggers.
  * **Standby Workflow:** Standard pads enter standby (blinking blue) on the first tap and start playback on the second. Tapping another standard pad moves standby to that pad.
  * **SE (Sound Effect) Playlists:** Playlists flagged as SE bypass standby for instant playback and can play simultaneously alongside standard pads. Tapping a playing SE pad fades it out and stops it.
  * **Script View & Auto-Scroll:** Displays per-track cue metadata (Act / Scene / Script notes) and automatically scrolls to the active cue.
  * **Show Timer & Remaining Time:** Tracks elapsed time since the show started alongside the remaining duration of the current track.
  * **Screen Wake Lock:** Prevents the device screen from sleeping while Show Mode is active.
* **Rehearsal Mode (`rehearsal`)**
  * **3-Level Pad Navigation:** Drill down across the pad grid from **Playlists → Songs → Markers**.
  * **Double-Tap Actions:** Double-tap a song pad to expand its markers. While playing inside the markers level, double-tap a pad to register or overwrite a cue marker at the current playback position.
  * **Seekable Progress Bar:** Click or tap the progress bar during playback to seek directly to any position.
  * **Drag-and-Drop Reordering:** Reorder playlists and songs in the side panel via HTML5 Drag and Drop (when stopped).
* **Edit Mode (`edit`)**
  * Configure pad grid dimensions (`1×1` to `8×8`); shrinking is blocked if any removed pad still contains data.
  * Rename playlists, toggle SE mode, and add, reorder, or delete tracks.
  * Batch import audio files from a folder (`webkitdirectory`).
  * Edit per-track gain (dB), end action (`auto_next` / `pause_at_end` / `stop_playlist`), interval delay (s), cue markers, and script metadata (Act / Scene / Script).
  * Automatically measure and display Peak / RMS levels (0 dBFS reference) on audio import.
  * Exclusive auditioning (previewing) per pad or per track.
* **Settings (`settings`)**
  * Adjust grid size, MIDI input device, pause/resume fade duration, and master audio processing parameters.

### 2. Audio Engine & Signal Processing (Web Audio API)
* **Signal Chain:** `Track Gain → 3-Band EQ → Master Gain → HPF → Limiter → Analyser → Output`
* **High-Pass Filter (HPF):** Removes DC offset and sub-bass rumble. 12 dB/oct Butterworth (`Q = 0.7071` fixed), adjustable cutoff from 20 to 120 Hz.
* **Master Limiter:** Implemented with `DynamicsCompressorNode` (`threshold`, `knee`, `ratio`, `attack`, `release`).
* **VU & Gain Reduction (GR) Meters:** Real-time canvas meters showing output peak level (dB) and limiter gain reduction.
* **Per-Track 3-Band Parametric EQ (Hidden, Edit Mode Only)**
  * Low-mid (peaking), Hi-mid (peaking), and Hi-shelf bands with ±12 dB gain range.
  * **How to Open:** Long-press (800 ms) the Peak/RMS readout in Edit Mode, or press `Ctrl + Shift + E` while auditioning a track.
  * Real-time FFT overlay with frequency response curve and draggable band handles for direct frequency and gain control.
  * Includes bypass toggle, reset to 0 dB, and automatic Peak/RMS re-measurement via `OfflineAudioContext`.

### 3. Web MIDI Integration
* Trigger pads via incoming MIDI Note On messages (`0x90`, velocity > 0).
* Configurable base note (`0–127`) and MIDI channel (`1–16`).
* Sends LED feedback to the paired MIDI output device (playing / blinking wait / ended).

### 4. Project Persistence & File I/O
* **IndexedDB (`cueq`):** Caches imported audio blobs locally in the browser and restores them automatically on reload. App preferences are stored in `localStorage` (`cueq.settings`).
* **File System Access API (`showDirectoryPicker`):** On supported desktop browsers (e.g., Chrome), exports and imports a project folder containing `show.json` and `audio/<songId>_<fileName>` with automatic audio linking.
* **Fallback:** On unsupported browsers, exports/imports `show.json` only and restores audio from IndexedDB.

### 5. Keyboard Shortcuts
* `Esc`: Stop all pads (closes an open dialog first if one is active).
* `Ctrl + Shift + E`: Open the EQ dialog for the currently auditioning track (Edit Mode only).

## Script Load Order

To support direct `file://` usage without ES Modules, scripts are loaded via standard `<script defer>` tags in the following dependency order. Do not change this order:

```text
util.js → store.js → audio.js → analysis.js → media.js
→ player.js / rehearsal.js / midi.js / vu.js
→ ui.js → panel.js → panel-events.js → dnd.js → project.js → main.js
