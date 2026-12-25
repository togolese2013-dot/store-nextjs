#!/bin/bash
# Copies the database backups of the server to this Mac, encrypted. Never erases anything.
#
#   scripts/copier-sauvegardes.sh              copy what is missing
#   scripts/copier-sauvegardes.sh installer    copy every day (and create the key in the Keychain)
#   scripts/copier-sauvegardes.sh ouvrir FILE  decrypt one copy next to it
#
# Settings: SAUVEGARDE_SERVEUR (user@host, asked by "installer"), SAUVEGARDE_CHEMIN, SAUVEGARDE_DOSSIER.
# The key only exists in the Keychain of this Mac: write it down elsewhere, or the copies are lost with it.
set -euo pipefail

CONFIG="$HOME/.config/togolese/sauvegardes.conf"
[[ -f "$CONFIG" ]] && source "$CONFIG"
SERVEUR="${SAUVEGARDE_SERVEUR:-}"
CHEMIN="${SAUVEGARDE_CHEMIN:-/opt/togolese/backend/backups}"
DOSSIER="${SAUVEGARDE_DOSSIER:-$HOME/Sauvegardes-togolese}"
CLE="togolese-sauvegardes"
LABEL="tg.togolese.sauvegardes"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"

cle() { security find-generic-password -s "$CLE" -w; }
# The key goes through the environment, never through the arguments other programs can read
chiffrer()   { PASSE="$(cle)" openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:PASSE; }
dechiffrer() { PASSE="$(cle)" openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:PASSE; }
echec() {
  echo "ÉCHEC : $1" >&2
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Sauvegardes togolese.tg"' -e 'end run' -- "$1" >/dev/null 2>&1 || true
  exit 1
}

case "${1:-copier}" in
  installer)
    [[ -n "$SERVEUR" ]] || read -r -p "Serveur (utilisateur@adresse) : " SERVEUR
    mkdir -p "$(dirname "$CONFIG")" "$HOME/Library/LaunchAgents" "$HOME/.local/bin"
    printf 'SAUVEGARDE_SERVEUR=%q\nSAUVEGARDE_CHEMIN=%q\nSAUVEGARDE_DOSSIER=%q\n' "$SERVEUR" "$CHEMIN" "$DOSSIER" > "$CONFIG"
    chmod 600 "$CONFIG"
    cle >/dev/null 2>&1 || security add-generic-password -a "$USER" -s "$CLE" -w "$(openssl rand -base64 32)"
    # Copied to the internal disk: the project may be on a disk that is not plugged in
    install -m 700 "$SCRIPT" "$HOME/.local/bin/togolese-sauvegardes"
    cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$HOME/.local/bin/togolese-sauvegardes</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>0</integer></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/togolese-sauvegardes.log</string>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/togolese-sauvegardes.log</string>
</dict></plist>
PLIST
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "Copie prévue chaque jour à midi, ou au réveil du Mac, dans $DOSSIER."
    echo "Notez la clé ailleurs que sur ce Mac (Trousseaux d'accès, « $CLE »)."
    exit 0 ;;
  ouvrir)
    [[ -f "${2:-}" && "$2" == *.enc ]] || echec "Fichier introuvable."
    dechiffrer < "$2" > "${2%.enc}"
    gzip -t "${2%.enc}" && echo "${2%.enc}"
    exit 0 ;;
  copier) ;;
  *) echo "Usage : $0 [copier|installer|ouvrir FICHIER]" >&2; exit 2 ;;
esac

[[ -n "$SERVEUR" ]] || echec "Serveur non réglé : lancez d'abord « installer »."
cle >/dev/null 2>&1 || echec "Clé absente : lancez d'abord « installer »."
umask 077
mkdir -p "$DOSSIER"
# -n: ssh must not swallow the list the loop below is reading
distant() { ssh -n -o BatchMode=yes -o ConnectTimeout=20 "$SERVEUR" "$@"; }

SOMMES="$(distant "cat $(printf %q "$CHEMIN/SHA256SUMS")")" || echec "Serveur injoignable, ou aucune sauvegarde."
PRESENTS="$(distant "ls $(printf %q "$CHEMIN")")" || echec "Serveur injoignable."
nouveaux=0
while read -r somme nom; do
  [[ "$nom" =~ ^backup_[0-9T-]+(_manuelle)?\.sql\.gz$ ]] || continue
  grep -qxF "$nom" <<< "$PRESENTS" || continue
  [[ -f "$DOSSIER/$nom.enc" ]] && continue
  distant "cat $(printf %q "$CHEMIN/$nom")" | chiffrer > "$DOSSIER/.partiel" || echec "La copie de $nom a échoué."
  # Decrypted again: what is kept is what the server had
  [[ "$(dechiffrer < "$DOSSIER/.partiel" | shasum -a 256 | cut -d' ' -f1)" == "$somme" ]] || echec "La copie de $nom est abîmée."
  mv "$DOSSIER/.partiel" "$DOSSIER/$nom.enc"
  nouveaux=$((nouveaux + 1))
done <<< "$SOMMES"

distant "touch $(printf %q "$CHEMIN/.derniere-copie")" || echec "Le serveur n'a pas pu noter la copie."
echo "$(date '+%Y-%m-%d %H:%M') : $nouveaux nouvelle(s) copie(s) dans $DOSSIER."
