export async function queryTonConsole(endpoint = "/v2/status", apiKey) {
  if (!/^\/v2\/[A-Za-z0-9_\-\/.?=&:%]*$/.test(endpoint) || endpoint.includes("//") || endpoint.includes("..")) {
    throw new Error("invalid TonAPI endpoint");
  }
  const url = new URL(endpoint, "https://tonapi.io");
  if (url.host !== "tonapi.io") throw new Error("invalid TonAPI endpoint");
  const res = await fetch(url, {
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    }
  });
  return res.json();
}
