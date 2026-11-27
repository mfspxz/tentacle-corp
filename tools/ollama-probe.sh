#!/usr/bin/env bash
# ollama-probe.sh — E2: run on the target server; recommends a model size or says not viable.
set -euo pipefail
mem_gb=$(free -g | awk '/^Mem:/{print $2}')
cpus=$(nproc)
disk_gb=$(df -BG / | awk 'NR==2{gsub("G","",$4); print $4}')
gpu="none"
command -v nvidia-smi >/dev/null 2>&1 && gpu="$(nvidia-smi --query-gpu=name --format=csv,noheader | head -1)"
echo "RAM: ${mem_gb}GB | CPU: ${cpus} | disk-free: ${disk_gb}GB | GPU: ${gpu}"
if [ "$mem_gb" -ge 32 ]; then echo "verdict: 27B Q4 viable (or 8B Q8)"; echo "suggest: qwen2.5:27b / llama3.1:8b"
elif [ "$mem_gb" -ge 12 ]; then echo "verdict: 8B Q4 viable"; echo "suggest: llama3.1:8b"
elif [ "$mem_gb" -ge 8 ]; then echo "verdict: 8B Q4 tight but workable (close other services)"; echo "suggest: llama3.2:3b safer"
else echo "verdict: NOT VIABLE for local inference — keep keyless lanes; revisit E2 with better hardware"; fi
