// Validation of stored template / role-profile versions (shared by the API and the editor).
import type { RoleProfileConfig, TemplateConfig } from "./types";
import { validateRoleProfile, validateTemplate, type ValidationResult } from "./validation";

export interface ConfigLike {
  kind: "TEMPLATE" | "ROLE_PROFILE";
  code: string;
  status: string;
  config: unknown;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Validates one version. Role profiles must fit the KPI block of the individual-contributor templates. */
export function validateConfigRow(row: ConfigLike, all: ConfigLike[] = []): ValidationResult {
  const c = row.config;
  try {
    if (row.kind === "TEMPLATE") {
      if (!isObj(c) || !isObj(c.componentWeights) || !Array.isArray(c.competencies) || !Array.isArray(c.growth) || !Array.isArray(c.defaultObjectives)) {
        return { errors: ["This template isn't in the v2 format (component weights, competencies, growth goals and KPIs)."], warnings: [] };
      }
      return validateTemplate(c as unknown as TemplateConfig);
    }
    if (!isObj(c) || !Array.isArray(c.metrics)) return { errors: ["A role profile needs a list of KPI metrics."], warnings: [] };
    const ic = all.find((r) => r.kind === "TEMPLATE" && r.status === "ACTIVE" && isObj(r.config) && (r.config as { kind?: string }).kind === "INDIVIDUAL");
    const kpi = (ic?.config as TemplateConfig | undefined)?.objectiveSplit?.kpi ?? 50;
    return validateRoleProfile(c as unknown as RoleProfileConfig, kpi);
  } catch (e) {
    return { errors: [`The configuration couldn't be read: ${(e as Error).message}`], warnings: [] };
  }
}
