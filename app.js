// IndexedDB setup for storing local audio blobs and playlists offline
const DB_NAME = 'BlueLocalMusicDB';
const DB_VERSION = 1;
const STORE_PLAYLISTS = 'playlists';
const STORE_TRACKS = 'tracks';

let db = null;
let playlists = [];
let activePlaylistId = null;
let modalMode = 'create';
let selectedIcon = '🎵';

let currentQueue = [];
let currentTrackIndex = -1;
let currentObjectUrl = null;

// DOM Elements
const homeView = document.getElementById('home-view');
const playlistView = document.getElementById('playlist-view');
const playlistsListEl = document.getElementById('playlists-list');
const songsListEl = document.getElementById('songs-list');
const currentPlaylistTitleEl = document.getElementById('current-playlist-title');

const toggleSearchBtn = document.getElementById('toggle-search-btn');
const homeSearchBar = document.getElementById('home-search-bar');
const playlistSearchInput = document.getElementById('playlist-search-input');

const openNewPlaylistBtn = document.getElementById('open-new-playlist-btn');
const backBtn = document.getElementById('back-btn');
const renamePlaylistBtn = document.getElementById('rename-playlist-btn');
const deletePlaylistBtn = document.getElementById('delete-playlist-btn');
const addSongsBtn = document.getElementById('add-songs-btn');
const audioFileInput = document.getElementById('audio-file-input');
const sortSongsBtn = document.getElementById('sort-songs-btn');

const playlistModal = document.getElementById('playlist-modal');
const playlistModalHeading = document.getElementById('playlist-modal-heading');
const playlistNameInput = document.getElementById('playlist-name-input');
const iconPicker = document.getElementById('icon-picker');
const cancelPlaylistModal = document.getElementById('cancel-playlist-modal');
const savePlaylistModal = document.getElementById('save-playlist-modal');

const miniPlayer = document.getElementById('mini-player');
const audioEl = document.getElementById('audio-element');
const playerSongTitle = document.getElementById('player-song-title');
const playerSongArtist = document.getElementById('player-song-artist');
const playPauseBtn = document.getElementById('play-pause-btn');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');
const seekBar = document.getElementById('seek-bar');
const currentTimeEl = document.getElementById('current-time');
const totalDurationEl = document.getElementById('total-duration');

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const database = event.target.result;
      if (!database.objectStoreNames.contains(STORE_PLAYLISTS)) {
        database.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(STORE_TRACKS)) {
        database.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dbGetAll(storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function dbGet(storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbPut(storeName, item) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(item);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function dbDelete(storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function formatDuration(seconds) {
  if (!seconds || isNaN(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function parseFileName(fileName) {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '');
  const parts = withoutExt.split(' - ');
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(' - ').trim()
    };
  }
  return {
    title: withoutExt.trim(),
    artist: 'Local Audio'
  };
}

function readAudioDuration(file) {
  return new Promise((resolve) => {
    const tempUrl = URL.createObjectURL(file);
    const tempAudio = new Audio();
    tempAudio.preload = 'metadata';
    tempAudio.onloadedmetadata = () => {
      const dur = tempAudio.duration;
      URL.revokeObjectURL(tempUrl);
      resolve(dur);
    };
    tempAudio.onerror = () => {
      URL.revokeObjectURL(tempUrl);
      resolve(0);
    };
    tempAudio.src = tempUrl;
  });
}

async function init() {
  db = await openDatabase();
  playlists = await dbGetAll(STORE_PLAYLISTS);
  playlists.sort((a, b) => a.createdAt - b.createdAt);
  renderPlaylists();
  registerServiceWorker();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

function renderPlaylists(filterText = '') {
  const query = filterText.trim().toLowerCase();
  const filtered = playlists.filter((p) => p.name.toLowerCase().includes(query));

  if (filtered.length === 0) {
    playlistsListEl.innerHTML = `<div class="empty-state">No playlists yet.<br>Tap <strong>+</strong> to create your first playlist.</div>`;
    return;
  }

  playlistsListEl.innerHTML = filtered
    .map(
      (pl) => `
      <div class="playlist-card" data-id="${pl.id}">
        <div class="playlist-card-left">
          <div class="playlist-icon-badge">${pl.icon || '🎵'}</div>
          <div class="playlist-meta">
            <h3>${escapeHtml(pl.name)}</h3>
            <p>${pl.songs.length} ${pl.songs.length === 1 ? 'song' : 'songs'}</p>
          </div>
        </div>
        <span class="chevron">›</span>
      </div>
    `
    )
    .join('');

  document.querySelectorAll('.playlist-card').forEach((card) => {
    card.addEventListener('click', () => openPlaylist(card.dataset.id));
  });
}

function getActivePlaylist() {
  return playlists.find((p) => p.id === activePlaylistId);
}

function openPlaylist(id) {
  activePlaylistId = id;
  const pl = getActivePlaylist();
  if (!pl) return;

  currentPlaylistTitleEl.textContent = pl.name;
  homeView.classList.remove('active');
  playlistView.classList.add('active');
  renderSongs();
}

function goHome() {
  activePlaylistId = null;
  playlistView.classList.remove('active');
  homeView.classList.add('active');
  renderPlaylists(playlistSearchInput.value);
}

function renderSongs() {
  const pl = getActivePlaylist();
  if (!pl) return;

  if (pl.songs.length === 0) {
    songsListEl.innerHTML = `<div class="empty-state">No songs in this playlist.<br>Tap <strong>+ Add Songs</strong> to pick files from your Android Music folder.</div>`;
    return;
  }

  songsListEl.innerHTML = pl.songs
    .map((song, idx) => {
      const isPlaying =
        currentQueue[currentTrackIndex] && currentQueue[currentTrackIndex].id === song.id;
      return `
        <div class="song-row ${isPlaying ? 'playing' : ''}" draggable="true" data-index="${idx}">
          <span class="drag-handle" aria-label="Drag to reorder">⋮⋮</span>
          <div class="song-info" data-index="${idx}">
            <div class="song-title">${escapeHtml(song.title)}</div>
            <div class="song-subtitle">${escapeHtml(song.artist)} • ${formatDuration(song.duration)}</div>
          </div>
          <div class="song-actions">
            <button class="row-btn move-up-btn" data-index="${idx}" aria-label="Move up">↑</button>
            <button class="row-btn move-down-btn" data-index="${idx}" aria-label="Move down">↓</button>
            <button class="row-btn delete-btn" data-index="${idx}" aria-label="Remove song">🗑</button>
          </div>
        </div>
      `;
    })
    .join('');

  attachSongRowEvents();
}

function attachSongRowEvents() {
  document.querySelectorAll('.song-info').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.index);
      const pl = getActivePlaylist();
      if (!pl) return;
      currentQueue = [...pl.songs];
      playTrackAtIndex(idx);
    });
  });

  document.querySelectorAll('.move-up-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      moveSong(Number(btn.dataset.index), -1);
    });
  });

  document.querySelectorAll('.move-down-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      moveSong(Number(btn.dataset.index), 1);
    });
  });

  document.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSong(Number(btn.dataset.index));
    });
  });

  let dragStartIndex = null;
  document.querySelectorAll('.song-row').forEach((row) => {
    row.addEventListener('dragstart', () => {
      dragStartIndex = Number(row.dataset.index);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
    });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      const dropIndex = Number(row.dataset.index);
      if (dragStartIndex === null || dragStartIndex === dropIndex) return;
      const pl = getActivePlaylist();
      if (!pl) return;
      const [moved] = pl.songs.splice(dragStartIndex, 1);
      pl.songs.splice(dropIndex, 0, moved);
      await dbPut(STORE_PLAYLISTS, pl);
      renderSongs();
    });
  });
}

async function moveSong(index, direction) {
  const pl = getActivePlaylist();
  if (!pl) return;
  const targetIndex = index + direction;
  if (targetIndex < 0 || targetIndex >= pl.songs.length) return;

  const temp = pl.songs[index];
  pl.songs[index] = pl.songs[targetIndex];
  pl.songs[targetIndex] = temp;

  await dbPut(STORE_PLAYLISTS, pl);
  renderSongs();
}

async function removeSong(index) {
  const pl = getActivePlaylist();
  if (!pl) return;
  const [removed] = pl.songs.splice(index, 1);
  await dbPut(STORE_PLAYLISTS, pl);

  if (removed) {
    const stillUsed = playlists.some((p) => p.songs.some((s) => s.id === removed.id));
    if (!stillUsed) {
      await dbDelete(STORE_TRACKS, removed.id);
    }
  }
  renderSongs();
}

// Import local audio files from Android file picker
addSongsBtn.addEventListener('click', () => {
  audioFileInput.value = '';
  audioFileInput.click();
});

audioFileInput.addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  const pl = getActivePlaylist();
  if (!files.length || !pl) return;

  addSongsBtn.textContent = 'Importing...';
  addSongsBtn.disabled = true;

  for (const file of files) {
    const trackId = generateId();
    const { title, artist } = parseFileName(file.name);
    const duration = await readAudioDuration(file);

    // Store raw Blob in IndexedDB for persistent offline access
    await dbPut(STORE_TRACKS, {
      id: trackId,
      blob: file,
      type: file.type || 'audio/mpeg'
    });

    pl.songs.push({
      id: trackId,
      title,
      artist,
      duration
    });
  }

  await dbPut(STORE_PLAYLISTS, pl);
  addSongsBtn.textContent = '+ Add Songs';
  addSongsBtn.disabled = false;
  renderSongs();
});

sortSongsBtn.addEventListener('click', async () => {
  const pl = getActivePlaylist();
  if (!pl || pl.songs.length < 2) return;
  pl.songs.sort((a, b) => a.title.localeCompare(b.title));
  await dbPut(STORE_PLAYLISTS, pl);
  renderSongs();
});

// Audio playback engine
async function playTrackAtIndex(index) {
  if (index < 0 || index >= currentQueue.length) return;
  currentTrackIndex = index;
  const trackMeta = currentQueue[index];

  const storedTrack = await dbGet(STORE_TRACKS, trackMeta.id);
  if (!storedTrack || !storedTrack.blob) {
    alert('Audio file could not be loaded from local storage.');
    return;
  }

  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
  }
  currentObjectUrl = URL.createObjectURL(storedTrack.blob);

  audioEl.src = currentObjectUrl;
  playerSongTitle.textContent = trackMeta.title;
  playerSongArtist.textContent = trackMeta.artist;
  miniPlayer.classList.remove('hidden');

  try {
    await audioEl.play();
    playPauseBtn.textContent = '⏸';
    updateMediaSession(trackMeta);
  } catch (_) {
    playPauseBtn.textContent = '▶';
  }

  renderSongs();
}

function updateMediaSession(trackMeta) {
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: trackMeta.title,
      artist: trackMeta.artist
    });
    navigator.mediaSession.setActionHandler('play', () => {
      audioEl.play();
      playPauseBtn.textContent = '⏸';
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      audioEl.pause();
      playPauseBtn.textContent = '▶';
    });
    navigator.mediaSession.setActionHandler('previoustrack', playPrevious);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
  }
}

function playPrevious() {
  if (currentQueue.length === 0) return;
  const prevIdx = (currentTrackIndex - 1 + currentQueue.length) % currentQueue.length;
  playTrackAtIndex(prevIdx);
}

function playNext() {
  if (currentQueue.length === 0) return;
  const nextIdx = (currentTrackIndex + 1) % currentQueue.length;
  playTrackAtIndex(nextIdx);
}

playPauseBtn.addEventListener('click', () => {
  if (!audioEl.src) return;
  if (audioEl.paused) {
    audioEl.play();
    playPauseBtn.textContent = '⏸';
  } else {
    audioEl.pause();
    playPauseBtn.textContent = '▶';
  }
});

prevBtn.addEventListener('click', playPrevious);
nextBtn.addEventListener('click', playNext);
audioEl.addEventListener('ended', playNext);

audioEl.addEventListener('timeupdate', () => {
  if (!audioEl.duration) return;
  const percent = (audioEl.currentTime / audioEl.duration) * 100;
  seekBar.value = percent;
  currentTimeEl.textContent = formatDuration(audioEl.currentTime);
  totalDurationEl.textContent = formatDuration(audioEl.duration);
});

seekBar.addEventListener('input', () => {
  if (!audioEl.duration) return;
  audioEl.currentTime = (seekBar.value / 100) * audioEl.duration;
});

// Playlist Modal (Create / Rename)
function openPlaylistModal(mode) {
  modalMode = mode;
  if (mode === 'create') {
    playlistModalHeading.textContent = 'New Playlist';
    playlistNameInput.value = '';
    selectIcon('🎵');
  } else {
    const pl = getActivePlaylist();
    if (!pl) return;
    playlistModalHeading.textContent = 'Rename Playlist';
    playlistNameInput.value = pl.name;
    selectIcon(pl.icon || '🎵');
  }
  playlistModal.classList.remove('hidden');
  playlistNameInput.focus();
}

function selectIcon(icon) {
  selectedIcon = icon;
  document.querySelectorAll('.icon-choice').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.icon === icon);
  });
}

iconPicker.addEventListener('click', (e) => {
  const btn = e.target.closest('.icon-choice');
  if (btn) selectIcon(btn.dataset.icon);
});

openNewPlaylistBtn.addEventListener('click', () => openPlaylistModal('create'));
renamePlaylistBtn.addEventListener('click', () => openPlaylistModal('rename'));
cancelPlaylistModal.addEventListener('click', () => playlistModal.classList.add('hidden'));

savePlaylistModal.addEventListener('click', async () => {
  const name = playlistNameInput.value.trim();
  if (!name) return;

  if (modalMode === 'create') {
    const newPl = {
      id: generateId(),
      name,
      icon: selectedIcon,
      createdAt: Date.now(),
      songs: []
    };
    playlists.push(newPl);
    await dbPut(STORE_PLAYLISTS, newPl);
    renderPlaylists(playlistSearchInput.value);
  } else {
    const pl = getActivePlaylist();
    if (pl) {
      pl.name = name;
      pl.icon = selectedIcon;
      await dbPut(STORE_PLAYLISTS, pl);
      currentPlaylistTitleEl.textContent = pl.name;
    }
  }
  playlistModal.classList.add('hidden');
});

deletePlaylistBtn.addEventListener('click', async () => {
  const pl = getActivePlaylist();
  if (!pl) return;
  if (!confirm(`Delete "${pl.name}"?`)) return;

  const removedSongs = [...pl.songs];
  playlists = playlists.filter((p) => p.id !== pl.id);
  await dbDelete(STORE_PLAYLISTS, pl.id);

  for (const song of removedSongs) {
    const stillUsed = playlists.some((p) => p.songs.some((s) => s.id === song.id));
    if (!stillUsed) {
      await dbDelete(STORE_TRACKS, song.id);
    }
  }

  goHome();
});

toggleSearchBtn.addEventListener('click', () => {
  homeSearchBar.classList.toggle('hidden');
  if (!homeSearchBar.classList.contains('hidden')) {
    playlistSearchInput.focus();
  } else {
    playlistSearchInput.value = '';
    renderPlaylists('');
  }
});

playlistSearchInput.addEventListener('input', () => {
  renderPlaylists(playlistSearchInput.value);
});

backBtn.addEventListener('click', goHome);

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

init();
