import type { CrmMember } from "@/lib/crm";
import { fieldClass, labelClass } from "@/app/app/user-management/ui";

export function MemberField({ members, value, name }: { members: CrmMember[]; value?: string | null; name?: string | null }) {
  return <label className={labelClass}>Member *<select name="member_id" aria-label="Member *" required defaultValue={value ?? ""} className={fieldClass}>
    <option value="">Choose a staff member</option>
    {value && !members.some((member) => member.id === value) ? <option value={value} disabled>{name ?? "Previous member"} (inactive — choose another)</option> : null}
    {members.map((member) => <option key={member.id} value={member.id}>{member.display_name}</option>)}
  </select></label>;
}
