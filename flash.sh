#!/usr/bin/env bash
# ============================================================
#  GARUDA · Linux/macOS flasher
#  Usage:
#    ./flash.sh                       # auto-detect port, WROOM-32U UART
#    ./flash.sh /dev/ttyUSB0
#    ./flash.sh /dev/ttyUSB0 esp32-s3 uart
#    ./flash.sh /dev/ttyUSB0 esp32-c5 usb
#  Requires: python3 + esptool  (pip install --upgrade esptool)
# ============================================================
set -euo pipefail
cd "$(dirname "$0")"

PORT="${1:-}"
CHIP="${2:-esp32-wroom-32u}"
CONSOLE="${3:-uart}"

if ! python3 -c "import esptool" 2>/dev/null; then
  echo "esptool is not installed. Run: pip install --upgrade esptool" >&2
  exit 1
fi

if [[ -z "$PORT" ]]; then
  for p in /dev/ttyUSB* /dev/ttyACM*; do
    [[ -e "$p" ]] && PORT="$p" && break
  done
fi
if [[ -z "$PORT" ]]; then
  echo "No serial port found. Plug the board in and check /dev/ttyUSB* or /dev/ttyACM*." >&2
  exit 1
fi

case "$CHIP" in
  esp32-wroom-32u|esp32) CHIPTYPE=esp32;   BOOT=0x1000; FREQ=40m; NO_STUB=() ;;
  esp32-s3)             CHIPTYPE=esp32s3; BOOT=0x0;    FREQ=80m; NO_STUB=() ;;
  esp32-c5)             CHIPTYPE=esp32c5; BOOT=0x2000; FREQ=80m; NO_STUB=(--no-stub) ;;
  *) echo "Unknown chip: $CHIP (use esp32-wroom-32u | esp32-s3 | esp32-c5)" >&2; exit 1 ;;
esac

DIR="firmware/$CHIP/$CONSOLE"
for f in bootloader.bin partition-table.bin app.bin; do
  if [[ ! -f "$DIR/$f" ]]; then
    echo "Missing $DIR/$f. Available variants:" >&2
    ls -1 firmware/*/*/"$f" 2>/dev/null | sed 's#/'"$f"'##' >&2 || true
    exit 1
  fi
done

echo "Flashing Garuda → $CHIP ($CONSOLE) on $PORT"
python3 -m esptool --chip "$CHIPTYPE" -p "$PORT" -b 460800 \
  --before default_reset --after hard_reset "${NO_STUB[@]}" \
  write_flash --flash_mode dio --flash_size 4MB --flash_freq "$FREQ" \
  "$BOOT" "$DIR/bootloader.bin" \
  0x8000 "$DIR/partition-table.bin" \
  0x10000 "$DIR/app.bin"

echo "Done. Board reboots into Garuda."
