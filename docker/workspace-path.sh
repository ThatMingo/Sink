# Login shells (`bash -l`, used e.g. by Codex to run commands) source Debian's /etc/profile, which resets PATH for
# normal users and drops the harness and /data/tools folders. Re-add them (without duplicates) after that reset;
# entries already on PATH, such as a harness's own helper folder, are kept.
for sink_p in \
  /data/tools/android/platform-tools \
  /data/tools/android/cmdline-tools/latest/bin \
  /data/tools/java/bin \
  /data/tools/gopath/bin \
  /data/tools/go/bin \
  /data/tools/cargo/bin \
  /data/tools/bin \
  /data/harnesses/node_modules/.bin; do
  case ":$PATH:" in
    *":$sink_p:"*) ;;
    *) PATH="$sink_p:$PATH" ;;
  esac
done
unset sink_p
export PATH
