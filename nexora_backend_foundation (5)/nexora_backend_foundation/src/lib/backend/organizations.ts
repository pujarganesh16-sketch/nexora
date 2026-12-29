import { getSupabaseClient } from "./client";

export type OrganizationMembership = {
  organization_id: string;
  role: "owner" | "admin" | "member";
  organizations: {
    id: string;
    name: string;
    created_at: string;
  };
};

export async function listMyOrganizations(): Promise<OrganizationMembership[]> {
  const { data, error } = await getSupabaseClient()
    .from("organization_members")
    .select("organization_id, role, organizations!inner(id, name, created_at)")
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data ?? []) as unknown as OrganizationMembership[];
}

export async function createOrganization(name: string): Promise<string> {
  const normalizedName = name.trim();
  if (normalizedName.length < 2 || normalizedName.length > 120) {
    throw new Error("Organization name must contain 2 to 120 characters.");
  }

  const { data, error } = await getSupabaseClient().rpc("create_organization", {
    p_name: normalizedName,
  });

  if (error) throw error;
  if (typeof data !== "string") {
    throw new Error("The organization was created, but no organization ID was returned.");
  }
  return data;
}
