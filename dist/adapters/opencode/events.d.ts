import type { PermissionRequest, QuestionRequest } from "../../domain/attention.js";
export interface FormOptionLike {
    readonly label: string;
    readonly value: string;
    readonly description?: string;
}
export interface FormFieldLike {
    readonly key: string;
    readonly type: string;
    readonly title?: string;
    readonly description?: string;
    readonly custom?: boolean;
    readonly options?: readonly FormOptionLike[];
}
export interface FormLike {
    readonly id: string;
    readonly sessionID: string;
    readonly fields?: readonly FormFieldLike[];
}
export interface PermissionLike {
    readonly id: string;
    readonly sessionID: string;
    readonly action: string;
    readonly resources?: readonly string[];
    readonly save?: readonly string[];
}
/** Map a V2 form into the request shape the formatters and parsers expect. */
export declare function toQuestionRequest(form: FormLike): QuestionRequest;
/** Map a V2 permission request onto the V1 names the push builders use. */
export declare function toPermissionRequest(data: PermissionLike): PermissionRequest;
