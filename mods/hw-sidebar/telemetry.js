// Pure machine hardware telemetry command & parser for hw-sidebar (no gpui-* or herdr imports).

export const TELEMETRY_POLL_MS = 10000;
export const TELEMETRY_TIMEOUT_MS = 4500;

/**
 * Builds a POSIX shell command returning one tab-separated line:
 *   <cpu>\t<gpu>\t<ram>\t<disk>\t<watts>\t<tempC>
 * Missing metrics are printed as empty strings.
 */
export function buildMachineTelemetryCommand() {
  const script = [
    'os=$(uname -s 2>/dev/null || echo Linux)',
    'cpu=""; gpu=""; ram=""; disk=""; watts=""; temp=""',
    'if [ "$os" = "Darwin" ]; then',
    '  cpu=$(top -l 1 -n 0 2>/dev/null | awk \'/CPU usage/ {gsub("%",""); print int($3+$5)}\' | head -n1)',
    '  mem_total=$(sysctl -n hw.memsize 2>/dev/null || true)',
    '  if [ -n "$mem_total" ]; then',
    '    ram=$(vm_stat 2>/dev/null | awk -v total="$mem_total" \'',
    '      /page size of/ {for (i=1;i<=NF;i++) if ($i+0>0) ps=$i+0}',
    '      /Pages active:/ {act=$3+0}',
    '      /Pages wired down:/ {wired=$4+0}',
    '      /Pages occupied by compressor:/ {comp=$5+0}',
    '      END {if (ps>0 && total>0) print int(((act+wired+comp)*ps*100)/total)}',
    '    \')',
    '  fi',
    // "/" is the small read-only system volume on macOS; the person's files are on Data.
    '  disk=$(df -P /System/Volumes/Data 2>/dev/null | awk \'NR==2 {gsub("%",""); print $5}\')',
    'else',
    '  if [ -r /proc/stat ]; then',
    '    s1=$(awk \'NR==1 {for(i=2;i<=NF;i++) sum+=$i; idle=$5+$6; print sum, idle}\' /proc/stat)',
    '    sleep 0.2',
    '    s2=$(awk \'NR==1 {for(i=2;i<=NF;i++) sum+=$i; idle=$5+$6; print sum, idle}\' /proc/stat)',
    '    cpu=$(awk -v a="$s1" -v b="$s2" \'BEGIN {',
    '      split(a, x, " "); split(b, y, " ");',
    '      dt=y[1]-x[1]; di=y[2]-x[2];',
    '      if (dt>0) { p=int(((dt-di)*100)/dt); if (p<0) p=0; if (p>100) p=100; print p }',
    '    }\')',
    '  fi',
    '  if [ -r /proc/meminfo ]; then',
    '    ram=$(awk \'',
    '      /^MemTotal:/ {t=$2}',
    '      /^MemAvailable:/ {a=$2; has_a=1}',
    '      /^MemFree:/ {f=$2}',
    '      /^Buffers:/ {b=$2}',
    '      /^Cached:/ {c=$2}',
    '      END {',
    '        if (t>0) {',
    '          avail = has_a ? a : (f+b+c);',
    '          p = int(((t-avail)*100)/t);',
    '          if (p<0) p=0; if (p>100) p=100;',
    '          print p',
    '        }',
    '      }',
    '    \' /proc/meminfo)',
    '  fi',
    '  disk=$(df -P / 2>/dev/null | awk \'NR==2 {gsub("%",""); print $5}\')',
    '  if command -v nvidia-smi >/dev/null 2>&1; then',
    '    gpu=$(nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits 2>/dev/null | head -n1 | tr -d " ")',
    '  fi',
    '  if [ -z "$gpu" ]; then',
    '    for g in /sys/class/drm/card*/device/gpu_busy_percent; do',
    '      [ -r "$g" ] || continue',
    '      v=$(cat "$g" 2>/dev/null | tr -d " ")',
    '      case "$v" in [0-9]*) gpu="$v"; break ;; esac',
    '    done',
    '  fi',
    '  for p in /sys/class/hwmon/hwmon*/power*_average /sys/class/hwmon/hwmon*/power*_input /sys/class/power_supply/BAT*/power_now; do',
    '    [ -r "$p" ] || continue',
    '    raw=$(cat "$p" 2>/dev/null | tr -d " ")',
    '    w=$(awk -v r="$raw" \'BEGIN { if (r+0 > 0) { v=int((r+500000)/1000000); if (v>=1 && v<=600) print v } }\')',
    '    if [ -n "$w" ]; then watts="$w"; break; fi',
    '  done',
    '  best_t=0',
    '  for tf in /sys/class/hwmon/hwmon*/temp1_input /sys/class/thermal/thermal_zone*/temp; do',
    '    [ -r "$tf" ] || continue',
    '    raw=$(cat "$tf" 2>/dev/null | tr -d " ")',
    '    c=$(awk -v r="$raw" \'BEGIN { if (r+0 > 0) { v=int((r+500)/1000); if (v>=15 && v<=115) print v } }\')',
    '    if [ -n "$c" ] && [ "$c" -gt "$best_t" ]; then best_t="$c"; fi',
    '  done',
    '  if [ "$best_t" -gt 0 ]; then temp="$best_t"; fi',
    'fi',
    'printf "%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n" "$cpu" "$gpu" "$ram" "$disk" "$watts" "$temp"',
  ].join("\n");
  return { command: "sh", args: ["-c", script] };
}

function parsePct(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function parseRangeInt(raw, min, max) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  return rounded >= min && rounded <= max ? rounded : null;
}

export function parseMachineTelemetryOutput(stdout, now = Date.now()) {
  const line = String(stdout ?? "")
    .split(/\r?\n/)
    .find((l) => l.includes("\t"));
  if (!line) return null;
  const parts = line.split("\t");
  const cpu = parsePct(parts[0]);
  const gpu = parsePct(parts[1]);
  const ram = parsePct(parts[2]);
  const disk = parsePct(parts[3]);
  const watts = parseRangeInt(parts[4], 1, 600);
  const tempC = parseRangeInt(parts[5], 15, 115);

  if (cpu === null && gpu === null && ram === null && disk === null && watts === null && tempC === null) {
    return null;
  }
  return { cpu, gpu, ram, disk, watts, tempC, at: now };
}

export function telemetryTone(pct) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "normal";
  if (pct >= 90) return "high";
  if (pct >= 75) return "warn";
  return "normal";
}
