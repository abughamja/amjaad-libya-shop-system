import * as React from "react";
import { useState, useEffect, useRef } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Normalizes Eastern Arabic (٠-٩) and Persian (۰-۹) digits and Arabic decimal separators (٫ / ،)
 * to standard ASCII digits (0-9) and standard dot (.)
 */
export function normalizeNumerals(str: string): string {
  if (!str) return "";
  return str
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٫،]/g, ".")
    .replace(/,/g, ".");
}

export interface NumericInputProps
  extends Omit<React.ComponentProps<"input">, "value" | "onChange"> {
  value: number | string | undefined | null;
  onChange?: (val: number) => void;
  onValueChange?: (val: number, strVal: string) => void;
  allowNegative?: boolean;
  allowDecimals?: boolean;
  min?: number;
  max?: number;
  step?: number | string;
  emptyAsZero?: boolean;
}

export const NumericInput = React.forwardRef<HTMLInputElement, NumericInputProps>(
  (
    {
      value,
      onChange,
      onValueChange,
      allowNegative = false,
      allowDecimals = true,
      min,
      max,
      step = "any",
      emptyAsZero = true,
      className,
      placeholder,
      onFocus,
      onBlur,
      onKeyDown,
      ...props
    },
    ref
  ) => {
    const inputRef = useRef<HTMLInputElement | null>(null);

    // Initial string value
    const formatInitial = (val: number | string | undefined | null): string => {
      if (val === undefined || val === null) return "";
      if (val === 0 || val === "0") {
        return emptyAsZero ? "" : "0";
      }
      return String(val);
    };

    const [localStr, setLocalStr] = useState<string>(() => formatInitial(value));
    const [isFocused, setIsFocused] = useState(false);

    // Synchronize external value changes (e.g. F8 full payment, reset, external prop updates)
    useEffect(() => {
      const currentNum = parseFloat(normalizeNumerals(localStr));
      const targetNum =
        typeof value === "number"
          ? value
          : value !== undefined && value !== null && value !== ""
          ? parseFloat(normalizeNumerals(String(value)))
          : NaN;

      const currentEffective = isNaN(currentNum) ? 0 : currentNum;
      const targetEffective = isNaN(targetNum) ? 0 : targetNum;
      const diff = Math.abs(currentEffective - targetEffective);

      // If outside focus OR significantly changed externally (e.g. F8 button clicked)
      if (!isFocused || diff > 0.0001) {
        if (value === undefined || value === null || (value === 0 && emptyAsZero) || value === "") {
          if (!isFocused) setLocalStr("");
        } else {
          setLocalStr(String(value));
        }
      }
    }, [value, isFocused, emptyAsZero]);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      let raw = e.target.value;

      // 1. Convert Arabic/Persian digits to 0-9 and comma to dot
      raw = normalizeNumerals(raw);

      // If user typed dot first e.g. ".5", prefix with "0."
      if (raw === ".") {
        raw = "0.";
      }

      // 2. Sanitize characters based on decimals and negative allowance
      let sanitized = "";
      let hasDot = false;
      let hasMinus = false;

      for (let i = 0; i < raw.length; i++) {
        const char = raw[i];
        if (char >= "0" && char <= "9") {
          sanitized += char;
        } else if (char === "." && allowDecimals && !hasDot) {
          sanitized += ".";
          hasDot = true;
        } else if (char === "-" && allowNegative && !hasMinus && i === 0) {
          sanitized += "-";
          hasMinus = true;
        }
      }

      // If leading zero before an integer digit, e.g. "05", strip leading zero -> "5"
      if (sanitized.length > 1 && sanitized.startsWith("0") && sanitized[1] !== ".") {
        sanitized = sanitized.replace(/^0+/, "") || "0";
      }

      setLocalStr(sanitized);

      // 3. Emit numeric value
      if (sanitized === "" || sanitized === "-") {
        onChange?.(0);
        onValueChange?.(0, sanitized);
        return;
      }

      const parsed = parseFloat(sanitized);
      if (!isNaN(parsed)) {
        onChange?.(parsed);
        onValueChange?.(parsed, sanitized);
      }
    };

    const handleInputBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsFocused(false);
      let parsed = parseFloat(normalizeNumerals(localStr));

      if (isNaN(parsed) || localStr === "" || localStr === "-") {
        setLocalStr(emptyAsZero ? "" : "0");
        onChange?.(0);
        onValueChange?.(0, emptyAsZero ? "" : "0");
      } else {
        if (min !== undefined && parsed < min) parsed = min;
        if (max !== undefined && parsed > max) parsed = max;
        const normalizedStr = String(parsed);
        setLocalStr(parsed === 0 && emptyAsZero ? "" : normalizedStr);
        onChange?.(parsed);
        onValueChange?.(parsed, normalizedStr);
      }

      onBlur?.(e);
    };

    return (
      <Input
        {...props}
        ref={(el) => {
          inputRef.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) (ref as any).current = el;
        }}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={cn("pointer-events-auto", className)}
        placeholder={placeholder}
        value={localStr}
        onChange={handleInputChange}
        onFocus={(e) => {
          setIsFocused(true);
          if (localStr === "0") {
            e.target.select();
          }
          onFocus?.(e);
        }}
        onBlur={handleInputBlur}
        onKeyDown={onKeyDown}
      />
    );
  }
);

NumericInput.displayName = "NumericInput";
