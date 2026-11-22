import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

const specPath = process.argv[2] || "../docs/api/openapi.yaml";
const resolvedPath = path.resolve(specPath);

try {
  const content = fs.readFileSync(resolvedPath, "utf8");
  const spec = yaml.load(content);

  // Basic validation
  const errors = [];

  if (!spec.openapi) errors.push("Missing 'openapi' version field");
  if (!spec.info) errors.push("Missing 'info' section");
  if (!spec.paths) errors.push("Missing 'paths' section");

  // Check paths have valid methods
  const validMethods = ["get", "post", "put", "patch", "delete", "options", "head"];
  for (const [path, methods] of Object.entries(spec.paths || {})) {
    for (const method of Object.keys(methods)) {
      if (!validMethods.includes(method.toLowerCase())) {
        errors.push(`Invalid method '${method}' in path '${path}'`);
      }
    }
  }

  // Check security schemes
  if (spec.components?.securitySchemes) {
    for (const [name, scheme] of Object.entries(spec.components.securitySchemes)) {
      if (!scheme.type) errors.push(`Security scheme '${name}' missing type`);
    }
  }

  if (errors.length > 0) {
    console.error("OpenAPI validation FAILED:");
    errors.forEach((e) => console.error("  - " + e));
    process.exit(1);
  } else {
    console.log("OpenAPI validation PASSED");
    console.log(`  Paths: ${Object.keys(spec.paths || {}).length}`);
    console.log(`  Version: ${spec.openapi}`);
    process.exit(0);
  }
} catch (err) {
  console.error("OpenAPI validation FAILED:", err.message);
  process.exit(1);
}