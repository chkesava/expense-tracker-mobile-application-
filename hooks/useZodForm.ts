// SPENDLY-779: thin wrapper around React Hook Form's useForm + the Zod
// resolver (@hookform/resolvers/zod, already installed). Schemas stay in
// shared/ with their own vitest coverage — this hook only wires one to RHF;
// it never validates or writes data itself.
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type FieldValues, type UseFormProps, type UseFormReturn } from "react-hook-form";
import type { z } from "zod";

export function useZodForm<TSchema extends z.ZodType<FieldValues, FieldValues>>(
  schema: TSchema,
  options?: Omit<UseFormProps<z.infer<TSchema>>, "resolver">
): UseFormReturn<z.infer<TSchema>> {
  return useForm<z.infer<TSchema>>({
    resolver: zodResolver(schema),
    mode: "onBlur",
    ...options,
  });
}
