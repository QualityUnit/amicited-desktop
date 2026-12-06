import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, unwrapExpression } from "../utils.ts";

const spawnMethods = new Set([
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "spawn",
  "spawnSync",
]);
const gitExecutable = /(?:^|[/\\])git(?:\.exe|\.cmd|\.bat)?$/i;
const gitShellCommand = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))(?:\s|$)/;
const skippedFile =
  /(?:^|\/)(?:apps\/server\/src\/vcs|packages\/[^/]+-testing|test|tests|testkit|testing|testUtils|fixtures|scripts|evals)\/|\.(?:test|spec|testkit)\.[cm]?[jt]sx?$/;

const unwrap = (node: unknown) => Option.getOrUndefined(unwrapExpression(node));
const propertyName = (node: unknown) => Option.getOrUndefined(getPropertyName(node));

function stringValue(node: unknown): string | undefined {
  const expression = unwrap(node);
  if (expression?.type === "Literal" && typeof expression.value === "string") {
    return expression.value;
  }
  if (expression?.type === "TemplateLiteral" && expression.expressions.length === 0) {
    return expression.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

function hasGitCommand(input: ESTree.Node | undefined) {
  const expression = unwrap(input);
  if (expression?.type !== "ObjectExpression") return false;
  return expression.properties.some(
    (property) =>
      property.type === "Property" &&
      (property.computed ? stringValue(property.key) : propertyName(property.key)) === "command" &&
      gitExecutable.test(stringValue(property.value) ?? ""),
  );
}

export default defineRule({
  meta: {
    type: "problem",
    // Catches literal "git" spawns only; it is a tripwire, not proof that every launch is routed.
    docs: { description: "Route Git subprocesses through VcsProcess, including optional Git." },
  },
  create(context) {
    if (skippedFile.test(context.filename.replaceAll("\\", "/"))) return {};

    const origin = (node: unknown, seen = new Set<ESTree.Node>()): string | undefined => {
      const expression = unwrap(node);
      if (expression === undefined || seen.has(expression)) return undefined;
      seen.add(expression);

      if (expression.type === "MemberExpression") {
        const name = expression.computed
          ? stringValue(expression.property)
          : propertyName(expression.property);
        const object = origin(expression.object, seen);
        return object !== undefined && name !== undefined ? `${object}/${name}` : undefined;
      }

      if (expression.type === "YieldExpression" && expression.delegate) {
        return origin(expression.argument, seen);
      }

      if (expression.type === "CallExpression") {
        const callee = unwrap(expression.callee);
        if (callee?.type === "Identifier" && callee.name === "require") {
          return stringValue(expression.arguments[0])?.replace(/^node:/, "");
        }
        if (origin(expression.callee, seen) === "util/promisify") {
          return origin(expression.arguments[0], seen);
        }
        return undefined;
      }

      if (expression.type !== "Identifier") return undefined;
      let scope = context.sourceCode.getScope(expression);
      while (scope !== null) {
        const variable = scope.set.get(expression.name);
        if (variable !== undefined) {
          const definition = variable.defs[0];
          if (
            definition?.type === "ImportBinding" &&
            definition.parent?.type === "ImportDeclaration"
          ) {
            const source = definition.parent.source.value.replace(/^node:/, "");
            return definition.node.type === "ImportSpecifier"
              ? `${source}/${propertyName(definition.node.imported)}`
              : source;
          }
          if (
            definition?.type === "Variable" &&
            definition.node.type === "VariableDeclarator" &&
            definition.node.id.type === "Identifier"
          ) {
            return origin(definition.node.init, seen);
          }
          if (
            definition?.type === "Parameter" &&
            (definition.node.type === "ArrowFunctionExpression" ||
              definition.node.type === "FunctionExpression") &&
            definition.node.params[0] === definition.name
          ) {
            const call = expressionForRunnerCallback(definition.node);
            return origin(call, seen);
          }
          return undefined;
        }
        if (scope.upper === null) break;
        scope = scope.upper;
      }
      return undefined;
    };

    return {
      CallExpression(node) {
        const first = stringValue(node.arguments[0]);
        const commandObject = hasGitCommand(node.arguments[0]);
        if (first === undefined && !commandObject) return;
        const target = origin(node.callee);
        if (target === undefined) return;
        const childMethod = target.startsWith("child_process/") ? target.split("/")[1] : undefined;
        const shellExecutable =
          childMethod === "exec" || childMethod === "execSync"
            ? gitShellCommand
                .exec(first ?? "")
                ?.slice(1)
                .find((token) => token !== undefined)
            : first;
        const direct =
          (childMethod !== undefined &&
            spawnMethods.has(childMethod) &&
            gitExecutable.test(shellExecutable ?? "")) ||
          (target === "effect/process/ChildProcess/make" && gitExecutable.test(first ?? "")) ||
          (/(?:^|\/)processRunner(?:\.[cm]?[jt]s)?\/ProcessRunner\/run$/i.test(target) &&
            commandObject);
        if (direct) context.report({ node, message: "Run Git through VcsProcess instead." });
      },
    };
  },
});

function expressionForRunnerCallback(node: ESTree.Node): ESTree.Node | undefined {
  const parent = node.parent;
  if (parent?.type !== "CallExpression" || parent.callee.type !== "MemberExpression") {
    return undefined;
  }
  const method = propertyName(parent.callee.property);
  if (method === "use" && parent.arguments[0] === node) return parent.callee.object;
  if (method !== "flatMap") return undefined;
  if (parent.arguments[1] === node) return parent.arguments[0];
  const pipe = parent.parent;
  if (
    parent.arguments[0] === node &&
    pipe.type === "CallExpression" &&
    pipe.callee.type === "MemberExpression" &&
    propertyName(pipe.callee.property) === "pipe"
  ) {
    return pipe.callee.object;
  }
  return undefined;
}
