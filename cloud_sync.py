import os
import requests
import json
from datetime import datetime

# Diese Keys kommen aus den GitHub Secrets (oder lokal aus der .env)
CF_ACCOUNT_ID = os.getenv("CLOUDFLARE_ACCOUNT_ID", "")
CF_API_TOKEN = os.getenv("CLOUDFLARE_API_TOKEN", "")
# Dein KV-Namespace (aus der wrangler.toml)
KV_NAMESPACE_ID = os.getenv("CLOUDFLARE_KV_NAMESPACE_ID", "")

def sync_to_cloudflare(file_path, content):
    if not CF_ACCOUNT_ID or not CF_API_TOKEN or not KV_NAMESPACE_ID:
        print("[!] Cloudflare-Zugangsdaten fehlen. Überspringe Cloud-Sync.")
        return
    
    key = os.path.basename(file_path)
    url = f"https://api.cloudflare.com/client/v4/accounts/{CF_ACCOUNT_ID}/storage/kv/namespaces/{KV_NAMESPACE_ID}/values/{key}"
    
    headers = {
        "Authorization": f"Bearer {CF_API_TOKEN}",
        "Content-Type": "text/plain"
    }
    
    try:
        resp = requests.put(url, headers=headers, data=content)
        if resp.status_code == 200:
            print(f"[OK] {key} erfolgreich in Cloudflare KV gespiegelt.")
        else:
            print(f"[ERR] Fehler beim Cloudflare-Upload für {key}: {resp.text}")
    except Exception as e:
        print(f"[ERR] Netzwerkfehler: {e}")

if __name__ == "__main__":
    # Simuliere das Scannen des Projektordners (nur kleine Configs/JSONs)
    target_files = ["extensions.json", "CyberNode-status.json", ".env.example"]
    for file in target_files:
        if os.path.exists(file):
            with open(file, "r", encoding="utf-8") as f:
                content = f.read()
                sync_to_cloudflare(file, content)
