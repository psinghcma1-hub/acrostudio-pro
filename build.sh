#!/usr/bin/env bash
set -euo pipefail

# AcroStudio Pro — Optional Vercel build script to ensure all pinned vendor libraries exist
mkdir -p vendor/tesseract/lang

fetch_if_missing() {
  local dest="$1"
  local url="$2"
  if [ ! -s "$dest" ]; then
    echo "Fetching $dest..."
    curl -fsSL "$url" -o "$dest"
  fi
}

fetch_if_missing "vendor/pdf-lib.min.js" "https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js"
fetch_if_missing "vendor/pdf.min.js" "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js"
fetch_if_missing "vendor/pdf.worker.min.js" "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js"
fetch_if_missing "vendor/jszip.min.js" "https://unpkg.com/jszip@3.10.1/dist/jszip.min.js"
fetch_if_missing "vendor/mammoth.browser.min.js" "https://unpkg.com/mammoth@1.8.0/mammoth.browser.min.js"
fetch_if_missing "vendor/xlsx.full.min.js" "https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js"
fetch_if_missing "vendor/qrious.min.js" "https://unpkg.com/qrious@4.0.2/dist/qrious.min.js"
fetch_if_missing "vendor/supabase.min.js" "https://unpkg.com/@supabase/supabase-js@2.47.10/dist/umd/supabase.js"
fetch_if_missing "vendor/lucide.min.js" "https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js"

fetch_if_missing "vendor/tesseract/tesseract.min.js" "https://unpkg.com/tesseract.js@5.1.1/dist/tesseract.min.js"
fetch_if_missing "vendor/tesseract/worker.min.js" "https://unpkg.com/tesseract.js@5.1.1/dist/worker.min.js"
fetch_if_missing "vendor/tesseract/tesseract-core-simd-lstm.wasm.js" "https://unpkg.com/tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm.js"
fetch_if_missing "vendor/tesseract/tesseract-core-simd-lstm.wasm" "https://unpkg.com/tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm"
fetch_if_missing "vendor/tesseract/tesseract-core-lstm.wasm.js" "https://unpkg.com/tesseract.js-core@5.1.1/tesseract-core-lstm.wasm.js"
fetch_if_missing "vendor/tesseract/tesseract-core-lstm.wasm" "https://unpkg.com/tesseract.js-core@5.1.1/tesseract-core-lstm.wasm"
fetch_if_missing "vendor/tesseract/lang/eng.traineddata.gz" "https://tessdata.projectnaptha.com/4.0.0_fast/eng.traineddata.gz"

echo "AcroStudio Pro static assets ready."
