const productList = document.getElementById("product-list");
const form = document.getElementById("product-form");
const addPanel = document.querySelector(".add-panel");
const addFormWrap = document.getElementById("add-form-wrap");
const toggleFormButton = document.getElementById("toggle-form-btn");
const template = document.getElementById("product-card-template");
const loadingHint = document.getElementById("loading-hint");
const sortBySelect = document.getElementById("sort-by");
const importCsvButton = document.getElementById("import-csv-btn");
const exportCsvButton = document.getElementById("export-csv-btn");
const csvFileInput = document.getElementById("csv-file-input");
const editModal = document.getElementById("edit-modal");
const editForm = document.getElementById("edit-form");
const editIdInput = document.getElementById("edit-id");
const editNameInput = document.getElementById("edit-name");
const editSkuInput = document.getElementById("edit-sku");
const editRecommendedQtyInput = document.getElementById("edit-recommendedQty");
const cancelEditButton = document.getElementById("cancel-edit");
const deleteModal = document.getElementById("delete-modal");
const deleteMessage = document.getElementById("delete-message");
const cancelDeleteButton = document.getElementById("cancel-delete");
const confirmDeleteButton = document.getElementById("confirm-delete");
const lightModeButton = document.getElementById("light-mode-btn");
const darkModeButton = document.getElementById("dark-mode-btn");
const scanBarcodeButton = document.getElementById("scan-barcode-btn");
const scanModal = document.getElementById("scan-modal");
const scanVideo = document.getElementById("scan-video");
const exposureSlider = document.getElementById("exposure-slider");
const closeScanButton = document.getElementById("close-scan");

const DB_NAME = "parts-order-db";
const DB_VERSION = 1;
const STORE_NAME = "products";
const PAGE_SIZE = 10;

let db = null;
let loading = false;
let loadedCount = 0;
let hasMore = true;
let pendingDeleteId = null;
let currentSort = "createdAt";
const THEME_KEY = "parts-order-theme";
let formCollapsed = false;
let scanStream = null;
let scanTrack = null;

function normalizeBarcodeValue(value) {
  return String(value).replace(/\s+/g, "").toUpperCase();
}

function applyTheme(mode) {
  if (mode === "dark") {
    document.body.classList.add("dark-mode");
  } else {
    document.body.classList.remove("dark-mode");
  }
}

function applyFormCollapsedState(collapsed) {
  formCollapsed = collapsed;
  if (!addPanel || !addFormWrap || !toggleFormButton) return;
  addPanel.classList.toggle("collapsed", collapsed);
  addFormWrap.hidden = collapsed;
  toggleFormButton.textContent = collapsed ? "展開" : "收疊";
}

function createCard({ id, name, sku, recommendedQty, createdAt }) {
  const node = template.content.cloneNode(true);
  const barcodeValue = normalizeBarcodeValue(sku);
  const qtyText = Number.isFinite(Number(recommendedQty)) ? String(Number(recommendedQty)) : "0";
  const card = node.querySelector(".product-card");
  card.dataset.id = String(id);
  card.dataset.name = name;
  card.dataset.sku = barcodeValue;
  card.dataset.recommendedQty = qtyText;
  card.dataset.createdAt = String(createdAt || Date.now());
  card.querySelector(".product-name").textContent = name;
  card.querySelector(".product-sku").textContent = `配件品號：${barcodeValue}`;
  card.querySelector(".recommended-qty").textContent = qtyText;
  card.querySelector(".barcode-bars").textContent = `*${barcodeValue}*`;
  productList.appendChild(node);
}

function nearPageBottom() {
  const reached = window.innerHeight + window.scrollY;
  return reached >= document.body.offsetHeight - 220;
}

function openEditModal({ id, name, sku, recommendedQty, createdAt }) {
  editIdInput.value = String(id);
  editNameInput.value = name;
  editSkuInput.value = sku;
  editRecommendedQtyInput.value = String(recommendedQty);
  editForm.dataset.createdAt = String(createdAt || Date.now());
  editModal.hidden = false;
  editNameInput.focus();
}

function closeEditModal() {
  editModal.hidden = true;
  editForm.reset();
}

function openDeleteModal(id, name) {
  pendingDeleteId = id;
  deleteMessage.textContent = `確定刪除「${name}」嗎？`;
  deleteModal.hidden = false;
}

function closeDeleteModal() {
  pendingDeleteId = null;
  deleteModal.hidden = true;
}

async function openScanModal() {
  scanModal.hidden = false;
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
    scanVideo.srcObject = scanStream;
    scanTrack = scanStream.getVideoTracks()[0] || null;
    if (scanTrack) {
      const capabilities = scanTrack.getCapabilities ? scanTrack.getCapabilities() : {};
      if (capabilities.exposureCompensation) {
        exposureSlider.min = String(capabilities.exposureCompensation.min);
        exposureSlider.max = String(capabilities.exposureCompensation.max);
        exposureSlider.step = String(capabilities.exposureCompensation.step || 0.1);
      } else {
        exposureSlider.min = "-2";
        exposureSlider.max = "2";
        exposureSlider.step = "0.1";
      }
      exposureSlider.value = "0";
    }
  } catch (_error) {
    loadingHint.textContent = "無法啟用鏡頭，請確認相機權限";
  }
}

function closeScanModal() {
  if (scanStream) {
    scanStream.getTracks().forEach((track) => track.stop());
  }
  scanStream = null;
  scanTrack = null;
  scanVideo.srcObject = null;
  scanModal.hidden = true;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const upgradeDb = event.target.result;
      if (!upgradeDb.objectStoreNames.contains(STORE_NAME)) {
        const store = upgradeDb.createObjectStore(STORE_NAME, {
          keyPath: "id",
          autoIncrement: true
        });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function addProductToDb(product) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.add(product);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function clearProductsInDb() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function updateProductInDb(product) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.put(product);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function deleteProductFromDb(id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function getNextProductsFromDb(skip = 0, limit = PAGE_SIZE) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = (event) => {
      const rows = Array.isArray(event.target.result) ? event.target.result : [];
      if (currentSort === "recommendedQtyDesc") {
        rows.sort((a, b) => {
          const qtyA = Number(a.recommendedQty) || 0;
          const qtyB = Number(b.recommendedQty) || 0;
          if (qtyB !== qtyA) return qtyB - qtyA;
          return (b.createdAt || 0) - (a.createdAt || 0);
        });
      } else {
        rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      }
      resolve(rows.slice(skip, skip + limit));
    };
    request.onerror = () => reject(request.error);
  });
}

function getAllProductsFromDb() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const request = store.getAll();
    request.onsuccess = (event) => {
      const rows = Array.isArray(event.target.result) ? event.target.result : [];
      resolve(rows);
    };
    request.onerror = () => reject(request.error);
  });
}

function escapeCsvCell(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function parseCsvLine(line) {
  const result = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === "\"") {
      if (inQuotes && next === "\"") {
        cell += "\"";
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      result.push(cell);
      cell = "";
      continue;
    }
    cell += ch;
  }
  result.push(cell);
  return result;
}

function parseProductsFromCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) return [];
  const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const nameIndex = header.indexOf("name");
  const skuIndex = header.indexOf("sku");
  const qtyIndex = header.indexOf("recommendedqty");
  if (nameIndex < 0 || skuIndex < 0 || qtyIndex < 0) {
    throw new Error("CSV_HEADER_INVALID");
  }

  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const name = String(cols[nameIndex] ?? "").trim();
    const sku = normalizeBarcodeValue(String(cols[skuIndex] ?? "").trim());
    const recommendedQty = Number(String(cols[qtyIndex] ?? "").trim());
    if (!name || !sku || !Number.isFinite(recommendedQty) || recommendedQty < 0) {
      continue;
    }
    rows.push({
      name,
      sku,
      recommendedQty,
      createdAt: Date.now() + i
    });
  }
  return rows;
}

async function loadMore() {
  if (loading || !hasMore || !db) return;
  loading = true;
  loadingHint.textContent = "載入更多貨品中...";

  try {
    const rows = await getNextProductsFromDb(loadedCount, PAGE_SIZE);
    rows.forEach((item) => createCard(item));
    loadedCount += rows.length;
    hasMore = rows.length === PAGE_SIZE;

    if (!hasMore && loadedCount > 0) {
      loadingHint.textContent = "已載入全部配件";
    } else if (loadedCount === 0) {
      loadingHint.textContent = "目前沒有配件資料，請先新增";
    } else {
      loadingHint.textContent = "下拉中，自動載入更多貨品...";
    }
  } catch (_error) {
    loadingHint.textContent = "載入失敗，請稍後再試";
  } finally {
    loading = false;
  }
}

async function reloadFromStart() {
  loadedCount = 0;
  hasMore = true;
  productList.innerHTML = "";
  await loadMore();
}

if (form) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const name = String(data.get("name")).trim();
    const sku = normalizeBarcodeValue(String(data.get("sku")).trim());
    const recommendedQty = Number(String(data.get("recommendedQty")).trim());
    if (!name || !sku || !Number.isFinite(recommendedQty) || recommendedQty < 0) return;

    try {
      await addProductToDb({
        name,
        sku,
        recommendedQty,
        createdAt: Date.now()
      });
      form.reset();
      await reloadFromStart();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (_error) {
      loadingHint.textContent = "新增失敗，請稍後再試";
    }
  });
}

window.addEventListener("scroll", () => {
  if (nearPageBottom()) {
    loadMore();
  }
});

sortBySelect.addEventListener("change", async () => {
  currentSort = sortBySelect.value;
  await reloadFromStart();
});

lightModeButton.addEventListener("click", () => {
  applyTheme("light");
  window.localStorage.setItem(THEME_KEY, "light");
});

darkModeButton.addEventListener("click", () => {
  applyTheme("dark");
  window.localStorage.setItem(THEME_KEY, "dark");
});

toggleFormButton.addEventListener("click", () => {
  applyFormCollapsedState(!formCollapsed);
});

scanBarcodeButton.addEventListener("click", async () => {
  await openScanModal();
});

closeScanButton.addEventListener("click", () => {
  closeScanModal();
});

scanModal.addEventListener("click", (event) => {
  if (event.target === scanModal) {
    closeScanModal();
  }
});

exposureSlider.addEventListener("input", async () => {
  if (!scanTrack || !scanTrack.applyConstraints) return;
  const value = Number(exposureSlider.value);
  if (!Number.isFinite(value)) return;
  try {
    await scanTrack.applyConstraints({
      advanced: [{ exposureCompensation: value }]
    });
  } catch (_error) {
    // Unsupported on some browsers/devices.
  }
});

importCsvButton.addEventListener("click", () => {
  csvFileInput.click();
});

csvFileInput.addEventListener("change", async () => {
  const file = csvFileInput.files && csvFileInput.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const rows = parseProductsFromCsv(text);
    await clearProductsInDb();
    for (const row of rows) {
      await addProductToDb(row);
    }
    await reloadFromStart();
    loadingHint.textContent = `已匯入 ${rows.length} 筆配件`;
  } catch (_error) {
    loadingHint.textContent = "CSV 匯入失敗，請確認欄位為 name,sku,recommendedQty";
  } finally {
    csvFileInput.value = "";
  }
});

exportCsvButton.addEventListener("click", async () => {
  try {
    const rows = await getAllProductsFromDb();
    rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const csvRows = ["name,sku,recommendedQty,createdAt"];
    rows.forEach((row) => {
      csvRows.push([
        escapeCsvCell(row.name),
        escapeCsvCell(row.sku),
        escapeCsvCell(row.recommendedQty ?? 0),
        escapeCsvCell(row.createdAt ?? "")
      ].join(","));
    });
    const blob = new Blob([csvRows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "parts-export.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (_error) {
    loadingHint.textContent = "CSV 匯出失敗";
  }
});

productList.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const card = target.closest(".product-card");
  if (!card) return;

  const rawId = card.dataset.id;
  const id = Number(rawId);
  const currentName = card.dataset.name || "";
  const currentSku = card.dataset.sku || "";
  const currentRecommendedQty = Number(card.dataset.recommendedQty || "0");
  const currentCreatedAt = Number(card.dataset.createdAt || Date.now());
  if (!id) return;

  if (target.classList.contains("delete-btn")) {
    openDeleteModal(id, currentName);
    return;
  }

  if (target.classList.contains("edit-btn")) {
    openEditModal({
      id,
      name: currentName,
      sku: currentSku,
      recommendedQty: currentRecommendedQty,
      createdAt: currentCreatedAt
    });
  }
});

cancelEditButton.addEventListener("click", () => {
  closeEditModal();
});

editModal.addEventListener("click", (event) => {
  if (event.target === editModal) {
    closeEditModal();
  }
});

deleteModal.addEventListener("click", (event) => {
  if (event.target === deleteModal) {
    closeDeleteModal();
  }
});

cancelDeleteButton.addEventListener("click", () => {
  closeDeleteModal();
});

confirmDeleteButton.addEventListener("click", async () => {
  if (!pendingDeleteId) return;
  try {
    await deleteProductFromDb(pendingDeleteId);
    closeDeleteModal();
    await reloadFromStart();
  } catch (_error) {
    loadingHint.textContent = "刪除失敗，請稍後再試";
  }
});

editForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const id = Number(editIdInput.value);
  const name = editNameInput.value.trim();
  const sku = normalizeBarcodeValue(editSkuInput.value.trim());
  const recommendedQty = Number(editRecommendedQtyInput.value.trim());
  const createdAt = Number(editForm.dataset.createdAt || Date.now());
  if (!id || !name || !sku || !Number.isFinite(recommendedQty) || recommendedQty < 0) return;

  try {
    await updateProductInDb({
      id,
      name,
      sku,
      recommendedQty,
      createdAt
    });
    closeEditModal();
    await reloadFromStart();
  } catch (_error) {
    loadingHint.textContent = "編輯失敗，請稍後再試";
  }
});

async function init() {
  try {
    applyFormCollapsedState(true);
    const savedTheme = window.localStorage.getItem(THEME_KEY) || "light";
    applyTheme(savedTheme);
    db = await openDatabase();
    await loadMore();
  } catch (_error) {
    loadingHint.textContent = "資料庫初始化失敗";
  }
}

init();
