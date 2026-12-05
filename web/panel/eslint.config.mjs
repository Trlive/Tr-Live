import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

// eslint-config-next 15 eski (eslintrc) biçimindedir; düz yapılandırmaya FlatCompat ile çevrilir (Next 15 şablonu).
// Önceki dosya Next 16'nın düz biçimli alt yollarını içe aktarıyordu ve 15 ile `npm run lint` hiç açılmıyordu
// (ERR_MODULE_NOT_FOUND eslint-config-next/core-web-vitals).
const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  { ignores: [".next/**", "out/**", "build/**", "next-env.d.ts"] },
];

export default eslintConfig;
