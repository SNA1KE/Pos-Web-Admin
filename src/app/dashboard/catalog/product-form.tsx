"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { ProductDto } from "@/catalog/service";

/**
 * Create/edit form for a product and its variants.
 *
 * The browser sends prices as strings so no decimal is ever round-tripped through a
 * JavaScript float. Variant ids are included when editing; new variants have none. A
 * variant removed from the form is omitted from the payload, which the server turns
 * into an archive (never a delete).
 */

interface VariantDraft {
  key: string;
  id: string | null;
  name: string;
  sku: string;
  barcode: string;
  sellingPrice: string;
  cost: string;
  attributes: string;
}

function localKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `variant-${Math.random().toString(36).slice(2)}`;
}

function emptyVariant(): VariantDraft {
  return {
    key: localKey(),
    id: null,
    name: "",
    sku: "",
    barcode: "",
    sellingPrice: "",
    cost: "",
    attributes: "",
  };
}

/** Shortest exact decimal for display, e.g. 12.500000 -> 12.5. */
function moneyForInput(value: string | null): string {
  if (!value) return "";
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

function attributesForInput(value: Record<string, string> | null): string {
  if (!value) return "";
  return Object.entries(value)
    .map(([key, entry]) => `${key}=${entry}`)
    .join(", ");
}

function draftFromInitial(product: ProductDto): VariantDraft[] {
  return product.variants
    .filter((variant) => variant.archivedAt === null)
    .map((variant) => ({
      key: variant.id,
      id: variant.id,
      name: variant.name,
      sku: variant.sku,
      barcode: variant.barcode ?? "",
      sellingPrice: moneyForInput(variant.sellingPrice),
      cost: moneyForInput(variant.cost),
      attributes: attributesForInput(variant.attributes),
    }));
}

function parseAttributes(raw: string): { value: Record<string, string> | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: null };
  }

  const result: Record<string, string> = {};
  for (const part of trimmed.split(",")) {
    const segment = part.trim();
    if (segment === "") continue;
    const separator = segment.indexOf("=");
    if (separator < 1) {
      return { value: null, error: "Use name=value pairs separated by commas." };
    }
    const key = segment.slice(0, separator).trim();
    const value = segment.slice(separator + 1).trim();
    if (key === "" || key.length > 40) {
      return { value: null, error: "Attribute names must be 1 to 40 characters." };
    }
    if (value.length > 80) {
      return { value: null, error: "Attribute values must be at most 80 characters." };
    }
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      return { value: null, error: `Attribute "${key}" appears twice.` };
    }
    result[key] = value;
  }

  if (Object.keys(result).length > 20) {
    return { value: null, error: "At most 20 attributes are allowed." };
  }

  return { value: Object.keys(result).length > 0 ? result : null };
}

const MONEY_HINT = "Use a decimal such as 12.50 (up to 6 decimal places).";

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="text-xs text-red-600 dark:text-red-400" role="alert">
      {message}
    </p>
  );
}

export function ProductForm({
  mode,
  product,
}: {
  mode: "create" | "edit";
  product?: ProductDto;
}) {
  const router = useRouter();
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [variants, setVariants] = useState<VariantDraft[]>(
    product ? draftFromInitial(product) : [emptyVariant()],
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const archivedVariants = product?.variants.filter((variant) => variant.archivedAt !== null) ?? [];

  function updateVariant(key: string, field: keyof VariantDraft, value: string) {
    setVariants((current) =>
      current.map((variant) => (variant.key === key ? { ...variant, [field]: value } : variant)),
    );
  }

  function validateLocally(): Record<string, string> {
    const errors: Record<string, string> = {};

    if (name.trim().length < 1 || name.trim().length > 200) {
      errors.name = "Product name must be between 1 and 200 characters.";
    }
    if (description.trim().length > 2000) {
      errors.description = "Description must be at most 2000 characters.";
    }
    if (variants.length === 0) {
      errors.variants = "Add at least one variant.";
    }

    variants.forEach((variant, index) => {
      const prefix = `variants.${index}`;
      if (variant.name.trim().length < 1 || variant.name.trim().length > 120) {
        errors[`${prefix}.name`] = "Variant name must be between 1 and 120 characters.";
      }
      if (variant.sku.trim().length < 1 || variant.sku.trim().length > 64) {
        errors[`${prefix}.sku`] = "SKU must be between 1 and 64 characters.";
      }
      if (!/^\d{1,13}(?:\.\d{1,6})?$/.test(variant.sellingPrice.trim())) {
        errors[`${prefix}.sellingPrice`] = MONEY_HINT;
      }
      if (variant.cost.trim() !== "" && !/^\d{1,13}(?:\.\d{1,6})?$/.test(variant.cost.trim())) {
        errors[`${prefix}.cost`] = MONEY_HINT;
      }
      const attributes = parseAttributes(variant.attributes);
      if (attributes.error) {
        errors[`${prefix}.attributes`] = attributes.error;
      }
    });

    return errors;
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const localErrors = validateLocally();
    setFieldErrors(localErrors);
    if (Object.keys(localErrors).length > 0) {
      setFormError("Please correct the highlighted fields.");
      return;
    }

    const payload = {
      name: name.trim(),
      description: description.trim() === "" ? null : description.trim(),
      variants: variants.map((variant) => {
        const attributes = parseAttributes(variant.attributes);
        return {
          ...(variant.id ? { id: variant.id } : {}),
          name: variant.name.trim(),
          sku: variant.sku,
          barcode: variant.barcode.trim() === "" ? null : variant.barcode.trim(),
          sellingPrice: variant.sellingPrice.trim(),
          cost: variant.cost.trim() === "" ? null : variant.cost.trim(),
          attributes: attributes.value,
        };
      }),
    };

    setPending(true);
    try {
      const response = await fetch(
        mode === "edit" ? `/api/catalog/products/${product?.id}` : "/api/catalog/products",
        {
          method: mode === "edit" ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        product?: ProductDto;
      };

      if (!response.ok) {
        setFieldErrors(body.fields ?? {});
        setFormError(body.error ?? "The product could not be saved.");
        return;
      }

      if (body.product) {
        router.push(`/dashboard/catalog/${body.product.id}`);
        router.refresh();
      }
    } catch {
      setFormError("The server could not be reached. Your changes were not saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="flex flex-col gap-8" onSubmit={onSubmit} noValidate>
      {formError ? (
        <p
          className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300"
          role="alert"
        >
          {formError}
        </p>
      ) : null}

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-medium">Product</h2>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-600 dark:text-zinc-400">Name</span>
          <input
            className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
            maxLength={200}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
          <FieldError message={fieldErrors.name} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-600 dark:text-zinc-400">Description (optional)</span>
          <textarea
            className="min-h-24 rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
            maxLength={2000}
            onChange={(event) => setDescription(event.target.value)}
            value={description}
          />
          <FieldError message={fieldErrors.description} />
        </label>
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-medium">Variants</h2>
            <p className="text-xs text-zinc-500">
              Each variant is a sellable unit with its own SKU and price.
            </p>
          </div>
          <button
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            onClick={() => setVariants((current) => [...current, emptyVariant()])}
            type="button"
          >
            Add variant
          </button>
        </div>
        <FieldError message={fieldErrors.variants} />

        <ul className="flex flex-col gap-4">
          {variants.map((variant, index) => (
            <li
              key={variant.key}
              className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Variant {index + 1}</h3>
                {variants.length > 1 ? (
                  <button
                    className="text-sm text-zinc-500 underline underline-offset-4 hover:text-red-600 dark:hover:text-red-400"
                    onClick={() =>
                      setVariants((current) => current.filter((entry) => entry.key !== variant.key))
                    }
                    type="button"
                  >
                    Remove
                  </button>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-600 dark:text-zinc-400">Variant name</span>
                  <input
                    className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
                    maxLength={120}
                    onChange={(event) => updateVariant(variant.key, "name", event.target.value)}
                    placeholder="e.g. Large / Blue"
                    value={variant.name}
                  />
                  <FieldError message={fieldErrors[`variants.${index}.name`]} />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-600 dark:text-zinc-400">SKU</span>
                  <input
                    className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-700"
                    maxLength={64}
                    onChange={(event) => updateVariant(variant.key, "sku", event.target.value)}
                    placeholder="e.g. TSHIRT-L-BLUE"
                    value={variant.sku}
                  />
                  <FieldError message={fieldErrors[`variants.${index}.sku`]} />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-600 dark:text-zinc-400">Barcode (optional)</span>
                  <input
                    className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-700"
                    maxLength={64}
                    onChange={(event) => updateVariant(variant.key, "barcode", event.target.value)}
                    value={variant.barcode}
                  />
                  <FieldError message={fieldErrors[`variants.${index}.barcode`]} />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-600 dark:text-zinc-400">Attributes (optional)</span>
                  <input
                    className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
                    onChange={(event) => updateVariant(variant.key, "attributes", event.target.value)}
                    placeholder="size=L, colour=blue"
                    value={variant.attributes}
                  />
                  <FieldError message={fieldErrors[`variants.${index}.attributes`]} />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-600 dark:text-zinc-400">Selling price</span>
                  <input
                    className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-700"
                    inputMode="decimal"
                    onChange={(event) => updateVariant(variant.key, "sellingPrice", event.target.value)}
                    placeholder="12.50"
                    value={variant.sellingPrice}
                  />
                  <FieldError message={fieldErrors[`variants.${index}.sellingPrice`]} />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-zinc-600 dark:text-zinc-400">Cost (optional)</span>
                  <input
                    className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-700"
                    inputMode="decimal"
                    onChange={(event) => updateVariant(variant.key, "cost", event.target.value)}
                    placeholder="7.25"
                    value={variant.cost}
                  />
                  <FieldError message={fieldErrors[`variants.${index}.cost`]} />
                </label>
              </div>
            </li>
          ))}
        </ul>

        {archivedVariants.length > 0 ? (
          <p className="text-xs text-zinc-500">
            {archivedVariants.length} archived variant{archivedVariants.length === 1 ? "" : "s"} not
            shown. Archived rows are kept for history and are not deleted.
          </p>
        ) : null}
      </section>

      <div className="flex items-center gap-3">
        <button
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          disabled={pending}
          type="submit"
        >
          {pending ? "Saving…" : mode === "edit" ? "Save changes" : "Create product"}
        </button>
        <button
          className="text-sm underline underline-offset-4"
          disabled={pending}
          onClick={() => router.push(product ? `/dashboard/catalog/${product.id}` : "/dashboard/catalog")}
          type="button"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
