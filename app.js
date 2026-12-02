const DB_NAME = "BlueWaveMusicDB";
const DB_VERSION = 1;
const STORE_SONGS = "songs";
const STORAGE_KEY = "bluewave_playlists_v2";

let db = null;
let playlists = [];
let activePlaylistId = null;
let queue = [];
let queueIndex = -1;
let currentBlobUrl = null;
let modalMode = "create";
let selectedIcon = "🎵";

const audio = document.getElementById("audio-player");

// --- INDEXEDDB SETUP FOR LOCAL ANDROID AUDIO FILES ---
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_SONGS)) {
        database.createObjectStore(STORE_SONGS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function saveSongBlob(songRecord) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, "readwrite");
    tx.objectStore(STORE_SONGS).put(songRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function getSongBlob(songId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, "readonly");
    const req = tx.objectStore(STORE_SONGS).get(songId);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getAllSongsMeta() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SONGS, "readonly");
    const req = tx.objectStore(STORE_SONGS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

// --- PLAYLIST STATE ---
function loadPlaylists() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved) && saved.length > 0) {
      playlists = saved;
      return;
    }
  } catch (_) {}
  playlists = [
    { id: "pl-default-1", name: "Favorites", icon: "🎵", songs: [] }
  ];
  savePlaylists();
}

function savePlaylists() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(playlists));
}

function getActivePlaylist() {
  return playlists.find((p) => p.id === activePlaylistId);
}

// --- HELPERS ---
function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add("hidden"), 2600);
}

function formatDuration(sec) {
  if (!sec || !isFinite(sec)) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function cleanFileName(filename) {
  return filename.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
}

function readAudioDuration(file) {
  return new Promise((resolve) => {
    const tempAudio = document.createElement("audio");
    const url = URL.createObjectURL(file);
    tempAudio.preload = "metadata";
    tempAudio.src = url;
    tempAudio.onloadedmetadata = () => {
      const dur = tempAudio.duration;
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    tempAudio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
  });
}

// --- RENDER HOME VIEW ---
function renderHome() {
  const container = document.getElementById("playlist-list");
  container.innerHTML = "";

  playlists.forEach((pl) => {
    const card = document.createElement("div");
    card.className = "playlist-card";
    card.innerHTML = `
      <div class="playlist-badge">${pl.icon || "🎵"}</div>
      <div class="playlist-info">
        <div class="playlist-name">${escapeHtml(pl.name)}</div>
        <div class="playlist-count">${pl.songs.length} ${pl.songs.length === 1 ? "song" : "songs"}</div>
      </div>
      <div class="chevron">›</div>
    `;
    card.addEventListener("click", () => openPlaylist(pl.id));
    container.appendChild(card);
  });
}

// --- RENDER PLAYLIST DETAIL VIEW ---
function openPlaylist(id) {
  activePlaylistId = id;
  document.getElementById("home-view").classList.remove("active");
  document.getElementById("playlist-view").classList.add("active");
  renderPlaylistDetail();
}

function renderPlaylistDetail() {
  const pl = getActivePlaylist();
  if (!pl) return;

  document.getElementById("playlist-title").textContent = pl.name;
  const list = document.getElementById("song-list");
  list.innerHTML = "";

  if (pl.songs.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        No songs in this playlist yet.<br/>
        Tap <strong>+ Add Songs</strong> (long-press in your Moto E Music folder to pick multiple tracks) or tap <strong>+ Folder</strong> to import everything at once.
      </div>
    `;
    return;
  }

  const currentSong = queue[queueIndex];

  pl.songs.forEach((song, idx) => {
    const isPlayingThis = currentSong && currentSong.id === song.id;
    const row = document.createElement("div");
    row.className = `song-row${isPlayingThis ? " playing" : ""}`;
    row.draggable = true;
    row.dataset.index = idx;

    const eqMarkup = isPlayingThis
      ? `<div class="eq-bars${audio.paused ? " paused" : ""}"><span></span><span></span><span></span></div>`
      : "";

    row.innerHTML = `
      <div class="drag-handle" title="Drag to reorder">⋮⋮</div>
      <div class="song-main">
        <div class="song-title">${escapeHtml(song.title)}</div>
        <div class="song-meta">Local Audio${song.duration ? " • " + formatDuration(song.duration) : ""}</div>
      </div>
      ${eqMarkup}
      <div class="song-actions">
        <button class="row-btn up-btn" title="Move Up" aria-label="Move Up">↑</button>
        <button class="row-btn down-btn" title="Move Down" aria-label="Move Down">↓</button>
        <button class="row-btn delete del-btn" title="Remove Song" aria-label="Remove">🗑</button>
      </div>
    `;

    row.querySelector(".song-main").addEventListener("click", () => {
      playFromPlaylist(pl, idx);
    });

    row.querySelector(".up-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      moveSong(idx, idx - 1);
    });

    row.querySelector(".down-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      moveSong(idx, idx + 1);
    });

    row.querySelector(".del-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      pl.songs.splice(idx, 1);
      savePlaylists();
      renderPlaylistDetail();
      renderHome();
      showToast("Song removed");
    });

    setupRowDragAndTouch(row, idx);
    list.appendChild(row);
  });
}

function moveSong(fromIdx, toIdx) {
  const pl = getActivePlaylist();
  if (!pl || toIdx < 0 || toIdx >= pl.songs.length || fromIdx === toIdx) return;
  const [item] = pl.songs.splice(fromIdx, 1);
  pl.songs.splice(toIdx, 0, item);
  savePlaylists();
  renderPlaylistDetail();
}

// --- DRAG & TOUCH REORDERING ---
let dragStartIndex = null;

function setupRowDragAndTouch(row, idx) {
  row.addEventListener("dragstart", () => {
    dragStartIndex = idx;
    row.classList.add("dragging");
  });

  row.addEventListener("dragend", () => {
    row.classList.remove("dragging");
    dragStartIndex = null;
  });

  row.addEventListener("dragover", (e) => e.preventDefault());

  row.addEventListener("drop", (e) => {
    e.preventDefault();
    if (dragStartIndex !== null && dragStartIndex !== idx) {
      moveSong(dragStartIndex, idx);
    }
  });

  const handle = row.querySelector(".drag-handle");
  handle.addEventListener("touchstart", () => {
    dragStartIndex = idx;
    row.classList.add("dragging");
  }, { passive: true });

  handle.addEventListener("touchmove", (e) => {
    if (dragStartIndex === null) return;
    const touch = e.touches[0];
    const target = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".song-row");
    if (target && target.dataset.index !== undefined) {
      const targetIdx = Number(target.dataset.index);
      if (targetIdx !== dragStartIndex) {
        moveSong(dragStartIndex, targetIdx);
        dragStartIndex = targetIdx;
      }
    }
  }, { passive: true });

  handle.addEventListener("touchend", () => {
    row.classList.remove("dragging");
    dragStartIndex = null;
  });
}

// --- MULTI-SONG & FOLDER IMPORT ---
async function importFilesIntoPlaylist(fileList, targetPlaylist) {
  const audioFiles = Array.from(fileList).filter((f) =>
    f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name)
  );

  if (audioFiles.length === 0) {
    showToast("No audio files found in selection");
    return;
  }

  showToast(`Importing ${audioFiles.length} ${audioFiles.length === 1 ? "song" : "songs"}...`);

  for (const file of audioFiles) {
    const id = "song-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    const title = cleanFileName(file.name);
    const duration = await readAudioDuration(file);

    await saveSongBlob({
      id,
      title,
      duration,
      blob: file
    });

    targetPlaylist.songs.push({ id, title, duration });
  }

  savePlaylists();
  renderHome();
  if (activePlaylistId === targetPlaylist.id) {
    renderPlaylistDetail();
  }
  showToast(`Added ${audioFiles.length} ${audioFiles.length === 1 ? "song" : "songs"}!`);
}

// --- AUDIO PLAYBACK ENGINE ---
async function playFromPlaylist(pl, index) {
  queue = [...pl.songs];
  await playQueueIndex(index, pl.name);
}

async function playQueueIndex(index, sourceLabel = "Playing") {
  if (index < 0 || index >= queue.length) return;
  queueIndex = index;
  const track = queue[queueIndex];

  const record = await getSongBlob(track.id);
  if (!record || !record.blob) {
    showToast("Audio file missing from browser storage");
    return;
  }

  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
  }
  currentBlobUrl = URL.createObjectURL(record.blob);
  audio.src = currentBlobUrl;

  document.getElementById("mini-player").classList.remove("hidden");
  document.getElementById("mini-title").textContent = track.title;
  document.getElementById("mini-subtitle").textContent = sourceLabel;

  try {
    await audio.play();
    updatePlayPauseUI();
    renderPlaylistDetail();
    updateMediaSession(track.title, sourceLabel);
  } catch (err) {
    showToast("Tap Play to start audio");
  }
}

function updatePlayPauseUI() {
  const playIcon = document.getElementById("play-icon");
  const pauseIcon = document.getElementById("pause-icon");
  if (audio.paused) {
    playIcon.classList.remove("hidden");
    pauseIcon.classList.add("hidden");
  } else {
    playIcon.classList.add("hidden");
    pauseIcon.classList.remove("hidden");
  }
  renderPlaylistDetail();
}

function updateMediaSession(title, album) {
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: "Local Music",
      album
    });
    navigator.mediaSession.setActionHandler("play", () => audio.play());
    navigator.mediaSession.setActionHandler("pause", () => audio.pause());
    navigator.mediaSession.setActionHandler("previoustrack", () => playPrev());
    navigator.mediaSession.setActionHandler("nexttrack", () => playNext());
  }
}

function playNext() {
  if (queue.length === 0) return;
  const nextIdx = (queueIndex + 1) % queue.length;
  playQueueIndex(nextIdx, document.getElementById("mini-subtitle").textContent);
}

function playPrev() {
  if (queue.length === 0) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  const prevIdx = (queueIndex - 1 + queue.length) % queue.length;
  playQueueIndex(prevIdx, document.getElementById("mini-subtitle").textContent);
}

// --- MODAL FOR CREATE / RENAME PLAYLIST ---
function openModal(mode) {
  modalMode = mode;
  const backdrop = document.getElementById("modal-backdrop");
  const heading = document.getElementById("modal-heading");
  const input = document.getElementById("playlist-name-input");

  if (mode === "rename") {
    const pl = getActivePlaylist();
    heading.textContent = "Rename Playlist";
    input.value = pl ? pl.name : "";
    selectedIcon = pl ? pl.icon : "🎵";
  } else {
    heading.textContent = "New Playlist";
    input.value = "";
    selectedIcon = "🎵";
  }

  document.querySelectorAll(".icon-choice").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.icon === selectedIcon);
  });

  backdrop.classList.remove("hidden");
  setTimeout(() => input.focus(), 50);
}

function closeModal() {
  document.getElementById("modal-backdrop").classList.add("hidden");
}

function saveModal() {
  const name = document.getElementById("playlist-name-input").value.trim();
  if (!name) return;

  if (modalMode === "rename") {
    const pl = getActivePlaylist();
    if (pl) {
      pl.name = name;
      pl.icon = selectedIcon;
      savePlaylists();
      renderPlaylistDetail();
      renderHome();
    }
  } else {
    const newPl = {
      id: "pl-" + Date.now(),
      name,
      icon: selectedIcon,
      songs: []
    };
    playlists.push(newPl);
    savePlaylists();
    renderHome();
    openPlaylist(newPl.id);
  }
  closeModal();
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[m]));
}

// --- EVENT WIRING ---
window.addEventListener("DOMContentLoaded", async () => {
  db = await openDB();
  loadPlaylists();
  renderHome();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  const multiInput = document.getElementById("multi-file-input");
  const folderInput = document.getElementById("folder-file-input");

  document.getElementById("add-songs-btn").addEventListener("click", () => {
    multiInput.value = "";
    multiInput.click();
  });

  document.getElementById("add-folder-btn").addEventListener("click", () => {
    folderInput.value = "";
    folderInput.click();
  });

  // Home header folder import creates a playlist from the folder
  document.getElementById("import-folder-btn").addEventListener("click", () => {
    activePlaylistId = null;
    folderInput.value = "";
    folderInput.click();
  });

  multiInput.addEventListener("change", async (e) => {
    const target = getActivePlaylist() || playlists[0];
    await importFilesIntoPlaylist(e.target.files, target);
  });

  folderInput.addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    let target = getActivePlaylist();
    if (!target) {
      const folderName = files[0].webkitRelativePath?.split("/")[0] || "Moto E Music";
      target = { id: "pl-" + Date.now(), name: folderName, icon: "📁", songs: [] };
      playlists.push(target);
      savePlaylists();
      openPlaylist(target.id);
    }
    await importFilesIntoPlaylist(files, target);
  });

  document.getElementById("shuffle-all-btn").addEventListener("click", () => {
    const allTracks = playlists.flatMap((p) => p.songs);
    if (allTracks.length === 0) {
      showToast("Add some songs first!");
      return;
    }
    for (let i = allTracks.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [allTracks[i], allTracks[j]] = [allTracks[j], allTracks[i]];
    }
    queue = allTracks;
    playQueueIndex(0, "Shuffle All");
  });

  document.getElementById("back-btn").addEventListener("click", () => {
    activePlaylistId = null;
    document.getElementById("playlist-view").classList.remove("active");
    document.getElementById("home-view").classList.add("active");
    renderHome();
  });

  document.getElementById("new-playlist-fab").addEventListener("click", () => openModal("create"));
  document.getElementById("rename-playlist-btn").addEventListener("click", () => openModal("rename"));

  document.getElementById("delete-playlist-btn").addEventListener("click", () => {
    const pl = getActivePlaylist();
    if (!pl) return;
    playlists = playlists.filter((p) => p.id !== pl.id);
    savePlaylists();
    document.getElementById("back-btn").click();
    showToast("Playlist deleted");
  });

  document.getElementById("sort-songs-btn").addEventListener("click", () => {
    const pl = getActivePlaylist();
    if (!pl || pl.songs.length < 2) return;
    pl.songs.sort((a, b) => a.title.localeCompare(b.title));
    savePlaylists();
    renderPlaylistDetail();
    showToast("Sorted A–Z");
  });

  document.querySelectorAll(".icon-choice").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedIcon = btn.dataset.icon;
      document.querySelectorAll(".icon-choice").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
    });
  });

  document.getElementById("modal-cancel-btn").addEventListener("click", closeModal);
  document.getElementById("modal-save-btn").addEventListener("click", saveModal);

  document.getElementById("play-pause-btn").addEventListener("click", () => {
    if (audio.paused) audio.play();
    else audio.pause();
  });

  document.getElementById("next-btn").addEventListener("click", playNext);
  document.getElementById("prev-btn").addEventListener("click", playPrev);

  audio.addEventListener("play", updatePlayPauseUI);
  audio.addEventListener("pause", updatePlayPauseUI);
  audio.addEventListener("ended", playNext);

  audio.addEventListener("timeupdate", () => {
    if (!audio.duration) return;
    const pct = (audio.currentTime / audio.duration) * 100;
    document.getElementById("progress-fill").style.width = `${pct}%`;
  });

  document.getElementById("progress-track").addEventListener("click", (e) => {
    if (!audio.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    audio.currentTime = ratio * audio.duration;
  });
});
