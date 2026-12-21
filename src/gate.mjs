const SONARCLOUD_API = "https://sonarcloud.io/api";
const PROJECT_KEY_RE = /^[A-Za-z0-9_.:-]{1,400}$/;
const REVISION_RE = /^[0-9a-fA-F]{40}$/;
const GATE_STATUSES = new Set(["OK", "ERROR"]);
const TIMEOUT_MS = 10000;

function buildUrl(path, params) {
  const url = new URL(`${SONARCLOUD_API}/${path}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

async function fetchJson(request, url) {
  try {
    const response = await request(url, {
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response?.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function checkGate(project, revision, request = fetch) {
  if (project == null || project === "") return { status: "UNCHECKED" };
  if (typeof project !== "string" || !PROJECT_KEY_RE.test(project)) {
    return { status: "UNVERIFIED" };
  }
  if (typeof revision !== "string" || !REVISION_RE.test(revision)) {
    return { status: "UNVERIFIED" };
  }

  const analysesUrl = buildUrl("project_analyses/search", {
    project,
    branch: "main",
    ps: "1",
  });
  const analysesData = await fetchJson(request, analysesUrl);
  const analysis = Array.isArray(analysesData?.analyses)
    ? analysesData.analyses[0]
    : null;

  if (
    !analysis ||
    typeof analysis.revision !== "string" ||
    analysis.revision !== revision ||
    typeof analysis.key !== "string" ||
    analysis.key.length === 0
  ) {
    return { status: "UNVERIFIED" };
  }

  const analysisId = analysis.key;
  const gateUrl = buildUrl("qualitygates/project_status", { analysisId });
  const gateData = await fetchJson(request, gateUrl);
  const status = gateData?.projectStatus?.status;
  if (!GATE_STATUSES.has(status)) return { status: "UNVERIFIED" };

  return { status, project, revision, analysisId };
}
