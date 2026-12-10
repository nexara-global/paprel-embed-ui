import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dispatchPaprelCreateRecordRequested,
  dispatchPaprelResourceOpen,
  dispatchPaprelOperationSuccess,
  dispatchPaprelViewChange,
  PAPREL_EVENTS,
} from "./events.js";

describe("Paprel host events", () => {
  it("emits versioned view state", () => {
    const target = new EventTarget();
    let received: CustomEvent | undefined;
    target.addEventListener(PAPREL_EVENTS.viewChange, (event) => {
      received = event as CustomEvent;
    });

    dispatchPaprelViewChange(target, {
      source: { component: "paprel-journal-list" },
      reason: "page",
      state: { page: 2, pageSize: 25 },
    });

    assert.deepEqual(received?.detail, {
      version: 1,
      source: { component: "paprel-journal-list" },
      reason: "page",
      state: { page: 2, pageSize: 25 },
    });
  });

  it("allows the host to cancel resource navigation", () => {
    const target = new EventTarget();
    target.addEventListener(PAPREL_EVENTS.resourceOpen, (event) => event.preventDefault());

    const accepted = dispatchPaprelResourceOpen(target, {
      source: { component: "paprel-journal-list" },
      resource: "journal",
      id: "journal-1",
    });

    assert.equal(accepted, false);
  });

  it("emits a versioned operation success message", () => {
    const target = new EventTarget();
    let received: CustomEvent | undefined;
    target.addEventListener(PAPREL_EVENTS.operationSuccess, (event) => { received = event as CustomEvent; });

    dispatchPaprelOperationSuccess(target, {
      source: { component: "paprel-account-form" },
      action: "account.updated",
      message: "Account saved successfully.",
      resource: { type: "account", id: "account-1" },
    });

    assert.deepEqual(received?.detail, {
      version: 1,
      source: { component: "paprel-account-form" },
      action: "account.updated",
      message: "Account saved successfully.",
      resource: { type: "account", id: "account-1" },
    });
  });

  it("asks the host to create a record for a bank line", () => {
    const target = new EventTarget();
    let received: CustomEvent | undefined;
    target.addEventListener(PAPREL_EVENTS.createRecordRequested, (event) => {
      received = event as CustomEvent;
    });

    dispatchPaprelCreateRecordRequested(target, {
      source: { component: "paprel-bank-line-pairs" },
      recordType: "expense",
      bankAccountId: "acc-1",
      transaction: { id: "t1", amount: "-18.40", currency: "USD" },
    });

    assert.equal(received?.type, "paprel:create-record-requested");
    assert.equal(received?.detail.version, 1);
    assert.equal(received?.detail.recordType, "expense");
    assert.equal(received?.detail.transaction.id, "t1");
  });
});
