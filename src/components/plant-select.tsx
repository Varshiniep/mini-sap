import { inputCls } from "@/components/ui";

/** Plant filter (HVF1 / HVF2) for the MRP monitoring pages; submits as ?plant=. */
export function PlantSelect({ plants, value }: { plants: string[]; value?: string }) {
  return (
    <select name="plant" defaultValue={value ?? ""} className={inputCls} data-plant-select>
      <option value="">All plants</option>
      {plants.map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  );
}
