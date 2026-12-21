import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const WORKER_PATH = fileURLToPath(
  new URL("./pandas_worker.py", import.meta.url),
);
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const INSTALL_HINT =
  'Install Python 3 and pandas, then run "pip install -r requirements.txt".';

function missingPandas(stderr) {
  return (
    /No module named ['"]?pandas['"]?/i.test(stderr) ||
    /ModuleNotFoundError:[^\n]*pandas/i.test(stderr)
  );
}

function encodeFailure(result) {
  if (result.error) {
    if (result.error.code === "ENOENT") {
      return new Error(
        `Pandas adapter unavailable: Python 3 was not found. ${INSTALL_HINT}`,
      );
    }
    if (result.error.code === "ETIMEDOUT") {
      return new Error("Pandas adapter timed out after 30 seconds.");
    }
    if (
      result.error.code === "ENOBUFS" ||
      /maxBuffer/i.test(String(result.error.message || ""))
    ) {
      return new Error("Pandas adapter output exceeded the 16 MB limit.");
    }
  }

  if (result.signal) {
    return new Error("Pandas adapter was terminated before it could finish.");
  }

  const stderr = Buffer.isBuffer(result.stderr)
    ? result.stderr.toString("utf8")
    : typeof result.stderr === "string"
      ? result.stderr
      : "";

  if (missingPandas(stderr)) {
    return new Error(
      `Pandas adapter unavailable: pandas is not installed. ${INSTALL_HINT}`,
    );
  }

  return new Error(`Pandas adapter failed to process the CSV. ${INSTALL_HINT}`);
}

export const pandasAdapter = {
  id: "pandas",
  label: "Pandas",
  extension: "json",

  encode(csv, mode, policy) {
    const input = JSON.stringify({
      csv,
      mode,
      policy: policy === undefined ? null : policy,
    });

    const result = spawnSync(
      process.env.ROUNDTRIP_PYTHON || "python3",
      ["-I", WORKER_PATH],
      {
        input: Buffer.from(input, "utf8"),
        encoding: "buffer",
        env: { PATH: process.env.PATH ?? "" },
        maxBuffer: MAX_BUFFER_BYTES,
        shell: false,
        timeout: TIMEOUT_MS,
      },
    );

    if (result.error || result.status !== 0 || result.signal) {
      throw encodeFailure(result);
    }

    if (!result.stdout || result.stdout.length === 0) {
      throw new Error(`Pandas adapter produced no output. ${INSTALL_HINT}`);
    }

    return Buffer.isBuffer(result.stdout)
      ? result.stdout
      : Buffer.from(result.stdout);
  },

  decode(data) {
    let text;
    if (typeof data === "string") {
      text = data;
    } else if (Buffer.isBuffer(data)) {
      text = data.toString("utf8");
    } else {
      throw new TypeError("Pandas adapter decode expects a Buffer or string.");
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Invalid pandas adapter payload: malformed JSON.");
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error(
        "Invalid pandas adapter payload: expected a non-empty matrix.",
      );
    }

    const header = parsed[0];
    if (
      !Array.isArray(header) ||
      header.length === 0 ||
      !header.every((value) => typeof value === "string")
    ) {
      throw new Error(
        "Invalid pandas adapter payload: header must be a non-empty array of strings.",
      );
    }

    for (const row of parsed) {
      if (!Array.isArray(row) || row.length !== header.length) {
        throw new Error(
          "Invalid pandas adapter payload: rows must be arrays matching the header length.",
        );
      }
      for (const cell of row) {
        if (
          cell !== null &&
          typeof cell !== "string" &&
          typeof cell !== "number" &&
          typeof cell !== "boolean"
        ) {
          throw new Error(
            "Invalid pandas adapter payload: cells must be scalar values or null.",
          );
        }
      }
    }

    return parsed;
  },
};
