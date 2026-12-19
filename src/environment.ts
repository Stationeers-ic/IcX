import * as fs from "node:fs";
import * as path from "node:path";
import { DEVICES } from "@stationeers-ic/ic10";

export interface IcxDeviceBinding {
  prefabName: string;
  id?: number;
  name?: string;
}

export interface IcxHousingEnvironment {
  prefabName?: string;
  chipId?: number;
  devices: Record<string, IcxDeviceBinding>;
}

export interface IcxEnvironment {
  filePath?: string;
  defaultHousing?: string;
  housings: Record<string, IcxHousingEnvironment>;
  devices?: IcxDeviceBinding[];
}

export interface IcxDeviceProperty {
  name: string;
  canRead: boolean;
  canWrite: boolean;
}

export interface IcxDeviceDefinition {
  prefabName: string;
  title: string;
  properties: IcxDeviceProperty[];
}

export function getDevicePrefabNames(): string[] {
  return [
    ...new Set(Object.values(DEVICES).flatMap((device) => (device.PrefabName ? [device.PrefabName] : []))),
  ].sort();
}

export function getDeviceDefinition(prefabName: string): IcxDeviceDefinition | undefined {
  const device = Object.values(DEVICES).find((candidate) => candidate.PrefabName === prefabName);
  if (!device) return undefined;
  return {
    prefabName,
    title: device.Title ?? prefabName,
    properties: (device.logics ?? []).map((property) => ({
      name: property.name,
      canRead: property.permissions.includes("Read"),
      canWrite: property.permissions.includes("Write"),
    })),
  };
}

export function selectHousingEnvironment(
  environment: IcxEnvironment | undefined,
  housingName: string,
  useDefault = housingName === "Main",
): IcxHousingEnvironment | undefined {
  if (!environment) return undefined;
  return (
    environment.housings[housingName] ??
    (useDefault && environment.defaultHousing ? environment.housings[environment.defaultHousing] : undefined)
  );
}

export function environmentFromData(data: unknown, filePath?: string): IcxEnvironment {
  const environment: IcxEnvironment = { filePath, housings: {}, devices: [] };
  if (!data || typeof data !== "object") return environment;
  const root = data as {
    chips?: { id?: number; file?: string }[];
    devices?: {
      id?: number;
      PrefabName?: string;
      name?: string;
      chip?: number;
      pins?: { pin?: string; device?: number }[];
    }[];
  };
  const chips = new Map((root.chips ?? []).map((chip) => [chip.id, chip]));
  const devices = new Map((root.devices ?? []).map((device) => [device.id, device]));
  environment.devices = (root.devices ?? []).flatMap((device) =>
    device.PrefabName ? [{ prefabName: device.PrefabName, id: device.id, name: device.name }] : [],
  );
  for (const housing of root.devices ?? []) {
    if (housing.chip === undefined) continue;
    const housingEnvironment: IcxHousingEnvironment = {
      prefabName: housing.PrefabName,
      chipId: housing.chip,
      devices: {},
    };
    if (housing.PrefabName) {
      housingEnvironment.devices.db = {
        prefabName: housing.PrefabName,
        id: housing.id,
        name: housing.name,
      };
    }
    for (const pin of housing.pins ?? []) {
      if (!pin.pin) continue;
      const device = devices.get(pin.device);
      if (!device?.PrefabName) continue;
      housingEnvironment.devices[pin.pin.toLowerCase()] = {
        prefabName: device.PrefabName,
        id: device.id,
        name: device.name,
      };
    }
    const chipFile = chips.get(housing.chip)?.file;
    const housingName = chipFile ? path.basename(chipFile, path.extname(chipFile)) : "Main";
    environment.housings[housingName] = housingEnvironment;
    environment.defaultHousing ??= housingName;
  }
  return environment;
}

export function loadIcxEnvironmentForFile(sourcePath: string): IcxEnvironment | undefined {
  const environmentPath = findEnvironmentFile(sourcePath);
  if (!environmentPath) return undefined;
  try {
    const data = JSON.parse(fs.readFileSync(environmentPath, "utf8"));
    return environmentFromData(data, environmentPath);
  } catch {
    return undefined;
  }
}

function findEnvironmentFile(sourcePath: string): string | undefined {
  const sourceName = path.basename(sourcePath, path.extname(sourcePath));
  const defaultPath = path.join(path.dirname(sourcePath), `${sourceName}.ic.json`);
  if (fs.existsSync(defaultPath)) return defaultPath;
  const normalizedSource = path.normalize(sourcePath);
  let directory = path.dirname(sourcePath);
  for (let depth = 0; depth < 5; depth++) {
    let files: string[];
    try {
      files = fs.readdirSync(directory).filter((file) => file.endsWith(".ic.json"));
    } catch {
      files = [];
    }
    for (const file of files) {
      const environmentPath = path.join(directory, file);
      try {
        const data = JSON.parse(fs.readFileSync(environmentPath, "utf8")) as { chips?: { file?: string }[] };
        for (const chip of data.chips ?? []) {
          if (!chip.file) continue;
          const chipPath = path.resolve(directory, chip.file);
          if (
            path.normalize(chipPath) === normalizedSource ||
            path.basename(chip.file).toLowerCase() === `${sourceName}.ic10`.toLowerCase()
          ) {
            return environmentPath;
          }
        }
      } catch {
        continue;
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return undefined;
}
