import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateMonthlyPaye,
  staffLoanDeduction,
  staffLoanFringeBenefit,
  staffLoanInstalment,
  staffLoanSchedule,
} from "@/lib/payroll";
import { buildSalaryAdvice } from "@/lib/salary-advice";

test("instalment rounds up to the cent so the loan clears within the term", () => {
  assert.equal(staffLoanInstalment(5000, 3), 1666.67);
  assert.equal(staffLoanInstalment(6000, 6), 1000);
  const plan = staffLoanSchedule(5000, 1666.67, "2026-11");
  assert.deepEqual(plan.map((r) => r.period), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(plan.map((r) => r.amount), [1666.67, 1666.67, 1666.66]);
  assert.equal(plan.at(-1)!.balance, 0);
});

test("deduction never exceeds what is owed", () => {
  assert.equal(staffLoanDeduction(1000, 400), 400);
  assert.equal(staffLoanDeduction(1000, 0), 0);
  assert.equal(staffLoanDeduction(1000, 2500), 1000);
});

test("interest-free loan benefit: 1% of the balance a month, exempt for study and small loans", () => {
  assert.equal(staffLoanFringeBenefit({ principal: 10000, balanceBefore: 8000, purpose: "PERSONAL" }), 80);
  assert.equal(staffLoanFringeBenefit({ principal: 10000, balanceBefore: 8000, purpose: "STUDY" }), 0);
  assert.equal(staffLoanFringeBenefit({ principal: 3000, balanceBefore: 3000, purpose: "PERSONAL" }), 0);
});

test("loan benefit is taxed through PAYE", () => {
  const without = calculateMonthlyPaye(20000, {});
  const withBenefit = calculateMonthlyPaye(20000, {}, { taxableBenefits: 100 });
  assert.ok(withBenefit > without);
  assert.equal(withBenefit, calculateMonthlyPaye(20100, {}));
});

test("salary advice shows the staff loan repayment as its own line", () => {
  const advice = buildSalaryAdvice({
    basic_salary: 15000,
    allowances: {},
    deductions: { paye: 1000, staff_loan_repayment: 1666.67 },
    meta: { loan_balance: 3333.33, fringe_benefits: { staff_loan: 50 } },
  });
  const line = advice.otherDeductions.find((l) => l.key === "staff_loan_repayment");
  assert.equal(line?.label, "Staff Loan Repayment");
  assert.equal(advice.loanRepaidHere, true);
  assert.equal(advice.loanBalance, 3333.33);
  assert.equal(advice.loanBenefit, 50);
  assert.equal(advice.netPay, 15000 - 1000 - 1666.67);
});
