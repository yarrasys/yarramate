import { Component, type ReactNode } from "react";
import { useEditedFields } from "./query-fields.js";
import type { LayoutDirection } from "../layout-direction.js";
import type { LayoutMode } from "../layout-mode.js";
import type { ProjectionDefinition, ProjectionQuery } from "../projection.js";
import type {
  VisualViewOperation,
  VisualViewSummary,
} from "../adapters/visual/protocol-contract.js";
import {
  composeProjection,
  projectionPathFor,
  viewIdFrom,
} from "../adapters/visual/view-identity.js";

export interface SaveViewDialogProps {
  readonly views: readonly VisualViewSummary[];
  readonly activeViewId: string;
  readonly query: ProjectionQuery | null;
  /** The layout mode and direction in force on the canvas (ADR 0147). */
  readonly layout: LayoutMode;
  readonly direction: LayoutDirection;
  readonly showLifecycle: boolean;
  readonly showEvidence: boolean;
  readonly showOwnership: boolean;
  readonly showKindLabels: boolean;
  /**
   * Openness is the caller's, not the form's: every way in is somewhere else -
   * the rail's new-view button, three context-menu items - and two components
   * cannot both own one boolean. The strip's own `Save view` button is gone
   * with the rest of the strip's controls (#249).
   */
  readonly open: boolean;
  /**
   * The folder a NEW view declares. Comes from "New view in this folder…",
   * which names one by pointing at a view already in it, or from "New
   * folder…", which names one that does not exist yet. Undefined is no folder.
   */
  readonly folder: string | undefined;
  readonly onClose: () => void;
  /** Stages the write. Nothing is on disk until the changeset is committed. */
  readonly onStage: (operation: VisualViewOperation) => void;
}

export interface BuildPayloadParams {
  /** The view being overwritten, or undefined to mint a new one. */
  readonly id: string | undefined;
  /**
   * Every view id already in use, so a new one takes a free slug. The server
   * used to mint this; a staged row has to name the document it will write
   * before it is committed, so the browser mints it now (ADR 0103).
   */
  readonly taken: ReadonlySet<string>;
  /** Where the overwritten view's document already lives, if there is one. */
  readonly path: string | undefined;
  /**
   * Everything the view being overwritten already declares, carried through
   * in full underneath what this form owns. The form composes the fields it
   * has controls for; every other field - `nesting`, `fold`, `notation` - is
   * the view's own opinion and must survive a save that never asked about it.
   * Measured by ApertureX on 1.24.0: an overwrite that dropped
   * `nesting: [composition, assignment]` turned 69 subjects and 72 edges into
   * 65 and 105, because nothing contained the members any more. A new view
   * has nothing to carry.
   */
  readonly declared: ProjectionDefinition["presentation"] | undefined;
  /**
   * The folder this document declares, for a NEW view. An overwrite carries
   * its folder through `declared`; this names the one the opener chose.
   */
  readonly folder: string | undefined;
  readonly title: string;
  readonly description: string;
  readonly query: ProjectionQuery | null;
  /**
   * The layout mode and direction the canvas is drawing (ADR 0147). Both have
   * controls on screen now, so a save writes what is in force, the way it
   * writes the badge flags; there is nothing to carry from a declaration the
   * reviewer may have moved away from.
   */
  readonly layout: LayoutMode;
  readonly direction: LayoutDirection;
  readonly showLifecycle: boolean;
  readonly showEvidence: boolean;
  readonly showOwnership: boolean;
  readonly showKindLabels: boolean;
}

/**
 * Pure translation from the form's local state to the staged operation — no
 * active filter names an unfiltered view, since every field of a
 * `ProjectionQuery` is optional and `{}` is itself a valid, if unconstrained,
 * query.
 *
 * A saved view is a row in the changeset rather than a write (ADR 0103), so
 * this composes the whole projection document and the path it will occupy.
 * Overwriting keeps the path the view already has; a new view takes a fresh
 * slug beside every other one, and says which folder it belongs to rather than
 * being put in a directory named after it (ADR 0104).
 */
export const buildPayload = ({
  id,
  taken,
  path,
  declared,
  folder,
  title,
  description,
  query,
  layout,
  direction,
  showLifecycle,
  showEvidence,
  showOwnership,
  showKindLabels,
}: BuildPayloadParams): VisualViewOperation => {
  const viewId = id ?? viewIdFrom(title, taken);
  return {
    op: "write-view",
    path: path ?? projectionPathFor(viewId),
    projection: composeProjection({
      id: viewId,
      title,
      description,
      query: query ?? {},
      presentation: {
        // The view's own declaration first, so a field this form has no
        // control for is kept rather than dropped; what the form owns is
        // written over it.
        ...(declared ?? {}),
        layout,
        direction,
        // A folder is written only where there is one to write: an empty
        // string is not "no folder", it is a folder with no name, and the
        // schema refuses it.
        ...(folder === undefined || folder === "" ? {} : { folder }),
        showLifecycle,
        showEvidence,
        showOwnership,
        showKindLabels,
      },
    }),
  };
};

type TextControl = HTMLInputElement | HTMLTextAreaElement;
interface TextSelection {
  readonly start: number;
  readonly end: number;
  readonly direction: "forward" | "backward" | "none";
  readonly all: boolean;
}

/** Capture before React changes the DOM value, not after its selection collapsed.
 * Focus is not edit ownership. No wrapper element or focus change is needed. */
class PreserveTextSelection extends Component<{
  readonly value: string;
  readonly children: (ref: (control: TextControl | null) => void) => ReactNode;
}> {
  control: TextControl | null = null;

  getSnapshotBeforeUpdate(): TextSelection | null {
    const control = this.control;
    if (control === null || control.ownerDocument.activeElement !== control || control.value === this.props.value) return null;
    const start = control.selectionStart ?? 0;
    const end = control.selectionEnd ?? start;
    return { start, end, direction: control.selectionDirection ?? "none",
      all: start === 0 && end === control.value.length && start !== end };
  }

  componentDidUpdate(_previous: unknown, _state: unknown, selection: TextSelection | null): void {
    const control = this.control;
    if (selection === null || control === null || control.ownerDocument.activeElement !== control) return;
    const length = control.value.length;
    control.setSelectionRange(Math.min(selection.start, length), selection.all ? length : Math.min(selection.end, length), selection.direction);
  }

  render() {
    return this.props.children(control => { this.control = control; });
  }
}

interface SaveViewFormProps {
  readonly activeView: VisualViewSummary | null;
  /**
   * The folder the OPENER named — "New folder…" or "New view in this
   * folder…" — or undefined for every other way in. Only Save As New adopts
   * it; plain Save carries the active view's own folder, so while a folder is
   * preset the overwrite is disabled rather than offered (#299): pressing it
   * would silently drop the folder the reviewer just named, and adopting the
   * folder instead would silently MOVE the active view, which is the very
   * thing the carry rule exists to prevent.
   */
  readonly presetFolder: string | undefined;
  readonly onSubmit: (
    id: string | undefined,
    title: string,
    description: string,
  ) => void;
  readonly onCancel: () => void;
}

/**
 * The fields, mounted only while the panel is open.
 *
 * Untouched text follows the persisted view; only an edited control stays
 * local (#736). Mounting fresh when the form opens or changes view discards
 * the previous owner's half-typed text without making it workspace state.
 */
function SaveViewForm({
  activeView,
  presetFolder,
  onSubmit,
  onCancel,
}: SaveViewFormProps) {
  const { fields: { title, description }, edit } = useEditedFields(
    { title: activeView?.title ?? "", description: activeView?.description ?? "" },
    activeView,
  );

  // `title` and `description` are both required `nonEmptyText` in
  // `viewSavePayload`, so the form refuses exactly what the server would
  // reject rather than sending a save that can only come back as a fault.
  const incomplete = title.trim() === "" || description.trim() === "";
  // A folder preset means the opener asked for a NEW view in that folder, and
  // an overwrite is the one action that would ignore it (see the prop).
  const overwriteDropsFolder = presetFolder !== undefined;

  return (
    <div className="save-view-panel">
      <div id="save-view-panel-body" className="save-view-panel-body">
        <form
          className="save-view-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (incomplete) return;
            // Submission follows the one action a folder preset leaves
            // enabled: while the overwrite is disabled below, nothing this
            // form does may reach it.
            onSubmit(
              overwriteDropsFolder ? undefined : activeView?.id,
              title,
              description,
            );
          }}
        >
          <div>
            <label htmlFor="save-view-title">Title</label>
            <PreserveTextSelection value={title}>
              {(ref) => (
            <input
              ref={ref}
              id="save-view-title"
              type="text"
              value={title}
              onChange={(event) => edit("title", event.currentTarget.value)}
              required
            />
              )}
            </PreserveTextSelection>
          </div>
          <div>
            <label htmlFor="save-view-description">Description</label>
            <PreserveTextSelection value={description}>
              {(ref) => (
            <textarea
              ref={ref}
              id="save-view-description"
              value={description}
              onChange={(event) => edit("description", event.currentTarget.value)}
              required
            />
              )}
            </PreserveTextSelection>
          </div>
          <div className="save-view-actions">
            <button
              type="submit"
              disabled={activeView === null || incomplete || overwriteDropsFolder}
              // The reason, where the disabled button is: a control that
              // refuses without saying why reads as broken.
              title={
                overwriteDropsFolder
                  ? `Save overwrites the active view and keeps its own folder — Save As New puts the first view in "${presetFolder}".`
                  : undefined
              }
            >
              Save
            </button>
            <button
              type="button"
              disabled={incomplete}
              onClick={() => {
                if (incomplete) return;
                onSubmit(undefined, title, description);
              }}
            >
              Save As New
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


/**
 * Stages the reviewer's current filter and presentation as a named projection
 * document. "Save" overwrites whatever view is active and "Save As New" mints
 * a fresh id.
 *
 * Neither writes anything: both stage a row in the changeset (ADR 0103), which
 * is why the overwrite no longer asks first. The confirmation existed because
 * an overwrite was immediate and unundoable; a staged overwrite is a row the
 * reviewer can read, discard and undo before it lands, which is a better
 * answer than a dialog.
 *
 * Opened with a folder preset — "New folder…", "New view in this folder…" —
 * the overwrite is disabled (#299): it carries the active view's own folder
 * by design, so it is the one button that would silently drop the folder the
 * reviewer just named.
 */
export function SaveViewDialog({
  views,
  activeViewId,
  query,
  layout,
  direction,
  showLifecycle,
  showEvidence,
  showOwnership,
  showKindLabels,
  open,
  folder,
  onClose,
  onStage,
}: SaveViewDialogProps) {
  const activeView = views.find((view) => view.id === activeViewId) ?? null;

  const submit = (
    id: string | undefined,
    title: string,
    description: string,
  ) => {
    onStage(
      buildPayload({
        id,
        taken: new Set(views.map((view) => view.id)),
        // Overwriting writes the document the view already occupies, which is
        // not always the one its id would derive: a view saved into a folder
        // keeps its folder rather than being moved by a later save.
        path:
          id === undefined
            ? undefined
            : activeView?.path,
        // An overwrite carries everything the view already declares; a new
        // view carries nothing and takes the folder the caller named.
        declared: id === undefined ? undefined : activeView?.presentation,
        folder: id === undefined ? folder : (activeView?.presentation?.folder),
        title,
        description,
        query,
        layout,
        direction,
        showLifecycle,
        showEvidence,
        showOwnership,
        showKindLabels,
      }),
    );
  };

  if (!open) return null;
  return (
    <div className="save-view-control">
      <SaveViewForm
        // Remount when the reviewer switches view with the form open, so the
        // fields describe the view the Save button would overwrite.
        key={activeViewId}
        activeView={activeView}
        presetFolder={folder}
        onSubmit={(id, title, description) => {
          submit(id, title, description);
          onClose();
        }}
        onCancel={onClose}
      />
    </div>
  );
}
