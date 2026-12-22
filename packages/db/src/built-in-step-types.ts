import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The folder of step types that ship with the app, one folder each. Works
 * from both src/ (tsx, tests) and dist/ (built).
 */
export const builtInStepTypesFolder = path.join(
  __dirname,
  '..',
  'built-in-step-types',
);

/**
 * A step type that ships with the app and has no owner. Its folder holds the
 * code a version stores, as files (step.html, step.css, step.js), and
 * type.json with the rest.
 */
export interface BuiltInStepType {
  /** Its name in step_types. */
  name: string;
  /** What it is for, in a sentence or two: a model reads this to pick a step type. */
  description: string;
  /** The version of the step type that this code is. */
  version: number;
  html: string;
  css: string;
  /** Defines render({ data, seed, root, step, mode }). */
  js: string;
  /** A JSON Schema for what a step of this type holds in its data. */
  fieldSchema: Record<string, unknown>;
  /** Example data that matches fieldSchema. */
  sampleData: Record<string, unknown>;
}

const FOLDER_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type StepTypeCode = Pick<BuiltInStepType, 'html' | 'css' | 'js'>;

/**
 * A built-in step type from the text of its type.json and its code. Throws,
 * naming the folder, when type.json is not what it must be.
 */
export function parseBuiltInStepType(
  folderName: string,
  typeJson: string,
  code: StepTypeCode,
): BuiltInStepType {
  const wrong = (reason: string): Error =>
    new Error(`${folderName}/type.json ${reason}`);

  let described: unknown;
  try {
    described = JSON.parse(typeJson);
  } catch {
    throw wrong('is not JSON');
  }
  if (
    !isObject(described) ||
    typeof described.name !== 'string' ||
    typeof described.description !== 'string' ||
    !Number.isInteger(described.version) ||
    (described.version as number) < 1 ||
    !isObject(described.fieldSchema) ||
    !isObject(described.sampleData)
  ) {
    throw wrong(
      'must hold name, description, version (1 or more), fieldSchema and sampleData',
    );
  }

  return {
    name: described.name,
    description: described.description,
    version: described.version as number,
    html: code.html,
    css: code.css,
    js: code.js,
    fieldSchema: described.fieldSchema,
    sampleData: described.sampleData,
  };
}

/** One built-in step type, by its folder's name, such as "flash-card-general". */
export function readBuiltInStepType(folderName: string): BuiltInStepType {
  const folder = path.join(builtInStepTypesFolder, folderName);
  // The name is joined to a path, so it may only be a plain folder name.
  if (!FOLDER_NAME.test(folderName) || !existsSync(folder)) {
    throw new Error(`"${folderName}" is not a built-in step type`);
  }
  const read = (file: string): string =>
    readFileSync(path.join(folder, file), 'utf8');

  return parseBuiltInStepType(folderName, read('type.json'), {
    html: read('step.html'),
    css: read('step.css'),
    js: read('step.js'),
  });
}

/** Every built-in step type, in the order of their folders' names. */
export function readBuiltInStepTypes(): BuiltInStepType[] {
  return readdirSync(builtInStepTypesFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map(readBuiltInStepType);
}
