from fractions import Fraction
import importlib.util
from pathlib import Path
import re
import unittest

spec = importlib.util.spec_from_file_location("gate", Path(__file__).with_name("workbook-level-8-gate.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


def item(prompt, value="3", shape="alg.collect-terms", kind="fraction", face_kind="equation"):
    return {"number": 1, "shape": shape, "faceKind": face_kind, "prompt": prompt, "question": {},
            "answer": [{"name": "answer", "kind": kind, "value": value}], "printed": [prompt]}


def limits(question, step=""):
    return {name for name, _, _ in gate.r3_issues(question, step, gate.numeric_metrics(question))}


class SolutionArithmeticTests(unittest.TestCase):
    def test_rederives_the_substitution_and_the_steps_after_it(self):
        from workbook_level_8_solution import rederive_solution
        page = {
            "solution": ["Solution", "(a − b)^2 − 2b(a − b) + b^2 = (a − 2b)^2",
                         "Let u = a−b: u^2 − 2u + b^2.", "Factor in u: (u − b)^2.",
                         "Put a−b back for u: (a − 2b)^2."],
            "solutionProblems": [{"shape": "poly.factor-substitution",
                                  "question": {"expression": "(a-b)^2-2b(a-b)+b^2"}}],
        }
        self.assertEqual(list(rederive_solution(page)), [page["solution"][2]])
        page["solution"][2] = "Let u = a−b: u^2 − 2bu + b^2."
        self.assertEqual(list(rederive_solution(page)), [])
        page["solution"][3] = "Factor in u: (u + b)^2."
        self.assertEqual(list(rederive_solution(page)), [page["solution"][3]])

    def test_rederives_middle_arithmetic_even_when_the_last_line_is_correct(self):
        from workbook_level_8_solution import rederive_solution
        page = {"solution": ["Solution", "2 + 3 = 5", "Add: 2 + 3 = 6.", "5"]}
        self.assertEqual(list(rederive_solution(page)), ["Add: 2 + 3 = 6."])


class RulingTests(unittest.TestCase):
    def test_inline_alignment_uses_both_rails_and_the_widest_prompt(self):
        rows = [(91, 134, 141, 155), (91.5, 110, 141, 155)]
        self.assertTrue(gate.aligned_inline_boxes(rows))
        self.assertFalse(gate.aligned_inline_boxes([rows[0], (102, 110, 141, 155)]))
        self.assertFalse(gate.aligned_inline_boxes([rows[0], (91, 110, 141, 161)]))
        self.assertFalse(gate.aligned_inline_boxes([(91, 130, 160, 170)]))
        self.assertFalse(gate.aligned_inline_boxes([]))

    def test_echo_and_legacy_pairing(self):
        self.assertTrue(gate.echo_solution(["Solution", "4a + 7a − a = 10a", "1.", "4a+7a-a=10a"]))
        self.assertFalse(gate.echo_solution(["Solution", "4a + 7a − a = 10a", "1.", "Add the coefficients: 4+7−1=10."]))
        self.assertTrue(gate.echo_solution(["Solution", "4a + 7a − a = 10a", "4a+7a-a=10a"]))
        self.assertIsNotNone(gate.OLD_PAIRING_SHELL.search("Pair one of each kind."))
        self.assertIsNone(gate.OLD_PAIRING_SHELL.search("Each basket pairs with one tote."))

    def test_constant_fraction_is_checked_as_a_coefficient(self):
        self.assertEqual(limits(item("(-4/7) ÷ (3/5)", "-20/21", "alg.divide-monomials", "simplified-expression")), set())
        self.assertNotIn("fractionalCoefficientDenominator", limits(item("((-4/7)x^8) ÷ ((2/7)x^3)", "-2x^5", "alg.divide-monomials", "simplified-expression")))

    def test_bookwide_reduced_input_rule(self):
        self.assertEqual(gate.input_problems("6x/2 + 2x/3 + (4x+8)/6"), ["6x/2", "(4x+8)/6"])
        self.assertEqual(gate.input_problems("3x/2 + (x+4)/7"), [])
        self.assertFalse(gate.teaches_fraction_rewriting("Collect like terms, then simplify."))
        self.assertTrue(gate.teaches_fraction_rewriting("Reduce each fraction."))

    def test_echo_catches_labelled_restatement_and_bare_story_work(self):
        self.assertTrue(gate.echo_solution(["Solution", "3y^3(y^3-4) = 3y^6-12y^3", "1.", "Multiply each term: 3y^6-12y^3"]))
        story = [{"faceKind": "story"}]
        self.assertTrue(gate.echo_solution(["Solution", "What is the number?", "2x−9=−21, x = −6", "−6"], story))
        self.assertFalse(gate.echo_solution(["Solution", "What is the number?", "2x−9=−21", "Add 9: 2x = −12", "The number is −6."], story))
        self.assertTrue(gate.echo_solution(["Solution", "7x + 2x = 9x", "1.", "Add: 7+2=9", "2.", "Again: 7+2=9"]))

    def test_monomial_geometry_preserves_the_approved_prism_and_square_then_cube(self):
        def measure(question, value, label):
            prompt = "Write its " + label + " as one monomial."
            problem = item(prompt, value, "word.monomial-measure", "simplified-expression")
            problem["question"] = question
            return problem
        rectangle = measure({"length": 6, "width": 2}, "12x^2", "area in square centimetres")
        square = measure({"side": 3}, "9x^2", "area in square centimetres")
        prism = measure({"length": 2, "width": 2, "height": 3}, "12x^3", "volume in cubic centimetres")
        cube = measure({"edge": 2}, "8x^3", "volume in cubic centimetres")
        self.assertIsNone(gate.geometry_story_ladder_issue({"page": 239, "items": [rectangle, square, prism]}))
        prism["question"] = {"length": 3, "width": 2, "height": 2}
        self.assertIn("approved rectangular prism", gate.geometry_story_ladder_issue({"page": 239, "items": [rectangle, square, prism]}))
        self.assertIsNone(gate.geometry_story_ladder_issue({"page": 240, "items": [square, cube]}))
        self.assertIn("earlier review", gate.geometry_story_ladder_issue({"page": 240, "items": [cube, square]}))

    def test_bracket_mix_requires_both_a_repeat_and_a_factor_after_the_bracket(self):
        def bracket(expression, answer, extended=False):
            shape = "poly.factor-bracket-extended" if extended else "poly.factor-common-bracket"
            question = item(expression, answer, shape, "simplified-expression")
            question["question"] = {"expression": expression}
            return question
        further_factor = bracket("x^2(x+7)-4(x+7)", "(x+7)(x-2)(x+2)", True)
        variable_powers = bracket("5xy^2(x+3)+2xy(x+3)", "xy(x+3)(5y+2)", True)
        opposite = bracket("3(x-2)^2+2(2-x)", "(x-2)(3x-8)")
        letter = bracket("3x(x+2)^2+2x(x+2)", "x(x+2)(3x+8)")
        face = {"page": 377, "items": [further_factor, variable_powers, opposite, letter]}
        self.assertIsNone(gate.bracket_factoring_ladder_issue(face))
        face["items"][1] = further_factor
        self.assertIn("prescribed repeated bracket", gate.bracket_factoring_ladder_issue(face))

    def test_full_factoring_duplicate_keys_cross_the_practice_shape_and_print_order(self):
        earlier = item("2x^2+5x+3", "(2x+3)(x+1)", "poly.factor-quadratic", "simplified-expression")
        earlier["question"] = {"polynomial": "2x^2+5x+3"}
        earlier["fixedBookKey"] = "poly.factor-quadratic x"
        later = item("3+2x^2+5x", "(2x+3)(x+1)", "poly.factoring-coefficients", "simplified-expression")
        later["question"] = {"method": "quadratic", "expression": "3+2x^2+5x"}
        later["fixedBookKey"] = "poly.factoring-coefficients y"
        book = {}
        self.assertEqual(list(gate.repeated_book_questions({"page": 345, "region": "CA", "items": [earlier]}, book)), [])
        checked = list(gate.repeated_book_questions({"page": 346, "region": "CA", "items": [later]}, book))
        self.assertEqual(checked, [("repeat", "Question 1", (345, "Question 1"))])

    def test_composite_leading_choices_need_a_product_with_two_nonunit_leading_terms(self):
        def question(polynomial, answer):
            value = item(polynomial, answer, "poly.factor-quadratic", "simplified-expression")
            value["question"] = {"polynomial": polynomial}
            return value
        composite = question("8x^2+9x+1", "(8x+1)(x+1)")
        split = question("6x^2+7x+2", "(3x+2)(2x+1)")
        face = {"page": 347, "items": [composite]}
        self.assertIn("leading factor choices", gate.nonmonic_ladder_issue(face))
        face["items"].append(split)
        self.assertIsNone(gate.nonmonic_ladder_issue(face))

    def test_factoring_ladder_preserves_the_prescribed_negative_term_positions(self):
        def trinomial(text):
            question = item(text, "(x-5)(x-3)", "poly.factor-quadratic", "simplified-expression")
            question["question"] = {"polynomial": text}
            return question
        self.assertIn("negative middle", gate.factor_method_forms(trinomial("x^2-8x+15")))
        self.assertNotIn("negative middle", gate.factor_method_forms(trinomial("x^2+15-8x")))
        self.assertIn("negative last", gate.factor_method_forms(trinomial("x^2+x-6")))
        self.assertNotIn("negative last", gate.factor_method_forms(trinomial("x^2-6+x")))
        gcf = item("6x^3+9x^2", "3x^2(2x+3)", "poly.factor-gcf", "simplified-expression")
        gcf["question"] = {"expression": "6x^3+9x^2"}
        self.assertIn("number and letter factor", gate.factor_method_forms(gcf))
        gcf["question"] = {"expression": "5x^2+6x"}
        self.assertNotIn("number and letter factor", gate.factor_method_forms(gcf))

    def test_product_mix_revisits_four_six_and_nine_term_products(self):
        def product(text):
            question = item(text, shape="poly.expand-product")
            question["question"] = {"product": text}
            return question
        two = product("(x+1)(x-2)")
        mixed = product("(x+2)(x^2-x+1)")
        three = product("(x^2+2x+2)(2x^2-x+1)")
        face = {"page": 277, "items": [two, mixed, three], "solution": []}
        self.assertIsNone(gate.polynomial_expansion_ladder_issue(face))
        face["items"] = [two, mixed, mixed]
        self.assertIn("exact sizes", gate.polynomial_expansion_ladder_issue(face))
        self.assertIn("reorder trinomials", gate.polynomial_expansion_forms(product("(1+2x+x^2)(2x^2-x+1)")))
        first = {"page": 261, "items": [two]}
        next_back = {"page": 268, "items": [two, mixed, mixed]}
        self.assertEqual(gate.expansion_climb(next_back, first), (6, 4))
        next_back["items"].append(two)
        self.assertEqual(gate.expansion_climb(next_back, first), (4, 4))


    def test_square_sum_sheet_catches_renaming_and_reordering_across_faces(self):
        def square(expression, row="a-practice"):
            question = item(expression, shape="poly.expand-identity")
            question["question"] = {"expression": expression}
            question["rowId"] = row
            return question
        front = {"page": 281, "fixedSolution": True, "solution": ["Square both terms", "Add twice their product"],
                 "solutionProblems": [square("(3x^2+2y)^2")],
                 "items": [square("(x+y)^2"), square("(2x+y)^2"), square("(2x+2y)^2")]}
        back = {"page": 282, "solution": [], "items": [
            square("(r^2+s)^2", "b-review"), square("(2m^2+n)^2"), square("(2a^2+3b)^2")]}
        self.assertEqual(list(gate.square_of_sum_sheet_issues(front, back)), [])
        back["items"][2] = square("(2m+3n^2)^2")
        self.assertEqual([issue[0] for issue in gate.square_of_sum_sheet_issues(front, back)], ["R1"])
        back["items"].pop()
        self.assertIn("approved square practice count", [issue[1] for issue in gate.square_of_sum_sheet_issues(front, back)])
        back["items"].reverse()
        self.assertIn("square recall first", [issue[1] for issue in gate.square_of_sum_sheet_issues(front, back)])

    def test_monomial_ladder_requires_the_example_to_show_added_exponents(self):
        same = item("2x^2 × 3x^3", shape="alg.multiply-monomials")
        same["question"] = {"product": "2x^2×3x^3"}
        different = item("2x^2 × 3y^3", shape="alg.multiply-monomials")
        different["question"] = {"product": "2x^2×3y^3"}
        face = {"page": 223, "items": [same], "solution": ["Multiply coefficients", "Add matching exponents"]}
        self.assertIsNone(gate.monomial_ladder_issue(face))
        face["solution"].pop()
        self.assertIn("exponent calculation", gate.monomial_ladder_issue(face))
        face["items"] = [different]
        self.assertIn("letters, powers and operations", gate.monomial_ladder_issue(face))

    def test_symbolic_pair_stem_distinguishes_structure_but_ignores_letter_names(self):
        first = item("2 (−2 p^2)^2 = □", shape="alg.power-monomials")
        renamed = item("2 (−2 q^2)^2 = □", shape="alg.power-monomials")
        different = item("2 (−2 q^2 r)^2 = □", shape="alg.power-monomials")
        self.assertEqual(gate.stem(first), gate.stem(renamed))
        self.assertNotEqual(gate.stem(first), gate.stem(different))

    def test_triples_require_alternating_easy_letters_when_asked_to_choose(self):
        choose_z = item("3x+5y+2z=12;-4x+3y-2z=15;2x-3y+2z=-9", shape="system.linear")
        choose_x = item("2x+5y+3z=8;-2x+2y+4z=6;2x-3y+5z=32", shape="system.linear")
        face = {"page": 149, "items": [choose_z, choose_x], "solutionProblem": choose_z,
                "solution": ["Choose z because its coefficients have equal magnitude."], "instruction": "Choose and solve."}
        self.assertIsNone(gate.triple_ladder_issue(face))
        face["solution"] = ["Choose x because its coefficients have equal magnitude."]
        self.assertIn("chosen coefficient", gate.triple_ladder_issue(face))
        face["items"] = [choose_z, choose_z]
        self.assertIn("coefficient matching", gate.triple_ladder_issue(face))

    def test_larger_triples_require_exactly_two_equation_multiplications(self):
        two = item("8x-5y+6z=29;3x-2y+3z=13;2x-3y+2z=7", shape="system.linear")
        one = item("8x-5y+6z=29;3x-2y+3z=13;2x-3y+6z=19", shape="system.linear")
        three = item("8x-5y+7z=32;3x-2y+3z=13;2x-3y+2z=7", shape="system.linear")
        solution = ["Solution", "Multiply (2) by 2", "Multiply (3) by 3", "Subtract (1) from (2)", "Subtract (1) from (3)"]
        face = {"page": 155, "items": [two], "solution": solution, "fixedSolution": True,
                "solutionProblem": two}
        self.assertIsNone(gate.triple_ladder_issue(face))
        self.assertIsNone(gate.first_teaching_model_issue(face))
        for substitute in (one, three):
            face["items"] = [substitute]
            self.assertIn("coefficient matching", gate.triple_ladder_issue(face))
            self.assertIn("first new procedure", gate.first_teaching_model_issue(face))
        face["items"] = [two]
        solution.remove("Multiply (3) by 3")
        self.assertIn("fixed Solution", gate.triple_ladder_issue(face))

    def test_triple_continuation_requires_prior_fixed_model_for_every_question(self):
        outlined = item("x+2y+3z=29;2x+3y+3z=37;4x+y+3z=41", shape="system.linear")
        outlined["question"]["guide"] = "eliminate-z"
        fixed = {"page": 141, "items": [outlined], "fixedSolution": True, "solutionProblem": outlined,
                 "solution": ["Solution", "Eliminate z (2", "Eliminate z (3", "Substitute:"]}
        continued = {"page": 143, "region": "CA", "items": [outlined]}
        faces = {("CA", 141): fixed}
        self.assertIsNone(gate.triple_continuation_issue(continued, faces))
        fixed["fixedSolution"] = False
        self.assertIn("fixed Solution on page 141", gate.triple_continuation_issue(continued, faces))
        fixed["fixedSolution"] = True
        continued["items"].append(item("8x-5y+6z=29;3x-2y+3z=13;2x-3y+2z=7", shape="system.linear"))
        self.assertIn("Each assigned question", gate.triple_continuation_issue(continued, faces))

    def test_single_fraction_change_has_six_labelled_fields_and_no_second_solution(self):
        comparison = item("2x+2y=-2;x-y+z=-5;2y+z=6", shape="system.linear")
        comparison["question"]["guide"] = "adjust-triple-both"
        names = [phase + "-" + name for phase in ("before", "after") for name in "xyz"]
        comparison["answer"] = [{"name": name, "value": "1/2"} for name in names]
        face = {"page": 170, "items": [comparison], "solution": []}
        self.assertIsNone(gate.triple_ladder_issue(face))
        comparison["answer"].pop()
        self.assertIn("six marked fields", gate.triple_ladder_issue(face))

    def test_repeat_gate_covers_both_worked_and_practice_questions_in_each_locale(self):
        question = item("x+2=4")
        question["fixedBookKey"] = "eq.linear-exact same-question"
        first = {"page": 1, "region": "CA", "items": [], "solutionProblems": [question]}
        repeated = {"page": 72, "region": "CA", "items": [question]}
        seen = {}
        self.assertEqual(list(gate.repeated_book_questions(first, seen)), [])
        self.assertEqual(list(gate.repeated_book_questions({**repeated, "region": "US"}, seen)), [])
        self.assertEqual(list(gate.repeated_book_questions(repeated, seen)), [("repeat", "Question 1", (1, "Solution 1"))])
        later = {**repeated, "page": 145}
        self.assertEqual(list(gate.repeated_book_questions(later, seen)), [])
        no_identity = {**repeated, "items": [item("x+2=4")]}
        self.assertEqual(list(gate.repeated_book_questions(no_identity, seen)), [("missing", "Question 1", None)])

    def test_fraction_pairs_require_written_coefficients_and_expressions(self):
        both = item("(x+y)/2=(1/3)x+2;(2x-y)/5=(1/2)y+1", shape="system.linear")
        expressions = item("(x+y)/2=(x-4)/3;(2x-y)/4=(y+1)/2", shape="system.linear")
        self.assertTrue({"clear", "bracket-and-coefficient"} <= gate.pair_forms(both))
        self.assertNotIn("bracket-and-coefficient", gate.pair_forms(expressions))
        face = {"page": 117, "items": [expressions, both], "instruction": "Clear, then solve.", "solution": []}
        self.assertIsNone(gate.pair_transformation_issue(face))
        face["items"] = [expressions, expressions]
        self.assertIn("assigned equations", gate.pair_transformation_issue(face))

    def test_comparison_requires_the_two_procedures_and_the_instruction(self):
        pair = item("y=2x+1;3x+y=6", shape="system.linear")
        face = {"page": 129, "items": [pair], "instruction": "Solve.",
                "solution": ["Substitute (1) into (2)", "Subtract:", "Both methods give the same values."]}
        self.assertIn("both solving methods", gate.pair_transformation_issue(face))
        face["instruction"] = "Solve by elimination and substitution."
        self.assertIsNone(gate.pair_transformation_issue(face))
        face["solution"].pop()
        self.assertIn("actual system operation", gate.pair_transformation_issue(face))

    def test_story_solution_needs_the_method_between_equations_and_answer(self):
        lesson = item("Mixes weigh 33 g and 59 g.", shape="word.two-equations")
        face = {"page": 79, "items": [lesson], "solution": ["Solution", "2x+3y=33", "4x+5y=59"],
                "fixedSolution": True, "solutionProblems": [lesson]}
        self.assertIn("after writing", gate.first_teaching_model_issue(face))
        face["solution"] += ["Multiply (1) by 2: 4x+6y=66. Subtract: y=7."]
        self.assertIsNone(gate.first_teaching_model_issue(face))

    def test_elimination_choice_requires_both_operations_on_the_named_letter(self):
        add = item("3x+4y=2;2x-4y=-12", shape="system.linear")
        subtract = item("5x+3y=29;2x+3y=17", shape="system.linear")
        wrong_letter = item("5x+4y=29;5x+3y=23", shape="system.linear")
        self.assertTrue(gate.elimination_step_matches("choose-y", [add, subtract]))
        self.assertFalse(gate.elimination_step_matches("choose-y", [add, add]))
        self.assertFalse(gate.elimination_step_matches("choose-y", [add, wrong_letter]))

    def test_elimination_rejects_scaling_when_one_equation_would_suffice(self):
        one = item("2x+2y=22;3x+y=25", shape="system.linear")
        both = item("2x+3y=5;3x+5y=8", shape="system.linear")
        self.assertTrue(gate.elimination_step_matches("scale-both", [both]))
        self.assertFalse(gate.elimination_step_matches("scale-both", [one]))
        face = {"page": 67, "items": [both], "solution": ["Subtract:", "Substitute"]}
        self.assertIn("Multiply (1)", gate.elimination_ladder_issue(face))
        face["solution"] += ["Multiply (1)", "Multiply (2)"]
        self.assertIsNone(gate.elimination_ladder_issue(face))

    def test_unary_minus_on_a_variable_in_worked_prose(self):
        self.assertTrue(gate.HYPHEN_MINUS.search("Subtract: -y=−1"))
        self.assertTrue(gate.HYPHEN_MINUS.search("Eliminate x: −2y-z=−23"))
        self.assertFalse(gate.HYPHEN_MINUS.search("Subtract: −y−z=−1"))
        self.assertFalse(gate.HYPHEN_MINUS.search("Subtract in a two-step problem."))

    def test_common_and_answer_denominators(self):
        self.assertEqual(limits(item("1/12 + 1/5", "1/60")), set())
        self.assertEqual(limits(item("1/7 + 1/11")), set())
        self.assertIn("answerDenominator", limits(item("1 + x", "1/61")))
        self.assertIn("unsimplifiedAnswer", limits(item("1 + x", "2/6")))
        self.assertIn("answerDenominator", limits(item("1 + x", "2/120")))
        self.assertEqual(limits(item("x/7 + (2x+1)/11")), set())
        self.assertIn("answerDenominatorPrime", limits(item("x/13 + y", "1/13x+y", kind="simplified-expression")))

    def test_algebra_coefficient_and_solution_limits(self):
        self.assertEqual(limits(item("12x+(1/12)y", "1/12", "eq.linear-exact")), set())
        self.assertNotIn("integerCoefficient", limits(item("−13x + y")))
        self.assertNotIn("fractionalCoefficientDenominator", limits(item("(1/13)x + y")))
        self.assertNotIn("fractionalCoefficientDenominator", limits(item("x/13 + y")))
        self.assertNotIn("fractionalCoefficientDenominator", limits(item("(x+2y)/13 + z")))
        self.assertIn("algebraSolutionDenominator", limits(item("12x+y", "1/13", "eq.linear-exact")))
        self.assertNotIn("integerCoefficient", limits(item("x^2(x+2) − 16(x+2)", shape="poly.factor-bracket-extended")))
        self.assertNotIn("integerCoefficient", limits(item("x^2(x+2) − 9(x+2)", shape="poly.factor-bracket-extended")))

    def test_story_system_uses_the_printed_speeds_and_integer_durations(self):
        journey = item("They travel at 5 km/h and 13 km/h.", "3/2", "word.two-speeds", face_kind="fields")
        self.assertNotIn("integerCoefficient", limits(journey))
        self.assertIn("systemSolutionDenominator", limits(journey))
        journey["prompt"] = "They travel at 5 km/h and 11 km/h."
        journey["answer"][0]["value"] = "2"
        self.assertEqual(limits(journey), set())

    def test_system_constants_do_not_become_coefficients_across_lines(self):
        question = item("x+2y=22;2x+y=23", shape="system.linear")
        question["printed"] = ["x+2y=22", "x=□"]
        self.assertEqual(gate.numeric_metrics(question)["integerCoefficient"], 2)

    def test_system_fraction_allowed_only_by_matching_step(self):
        system = item("2x+3y=15;3x+4y=22", "1/12", "system.linear")
        self.assertIn("systemSolutionDenominator", limits(system, "Clear fractional coefficients."))
        self.assertNotIn("systemSolutionDenominator", limits(system, "Solve systems with fractional answers."))
        system["answer"][0]["value"] = "1/13"
        self.assertIn("algebraSolutionDenominator", limits(system, "Solve systems with fractional answers."))

    def test_fractional_system_allowance_stays_in_its_ladder_row(self):
        system = item("2x+3y=15;3x+4y=22", "1/12", "system.linear")
        step = "Start with fraction answers from this topic at the top of the page. Then practise whole coefficients."
        system["rowId"] = "b-review-08-1"
        self.assertNotIn("systemSolutionDenominator", limits(system, step))
        system["rowId"] = "b-practice-09-1"
        self.assertIn("systemSolutionDenominator", limits(system, step))
        self.assertNotIn("systemSolutionDenominator", limits(system, "Add or subtract where some answers are fractions."))

    def test_decimals_and_stories(self):
        self.assertEqual(limits(item("1.234 + 2.3")), set())
        self.assertEqual(limits(item("0.123", "0.123", kind="decimal")), set())
        self.assertIn("decimalPlaces", limits(item("1.2345 + 2.3")))
        self.assertNotIn("decimalPlaces", limits(item("1.2345 + 2.3"), "Round to thousandths."))
        self.assertIn("repeatingDecimalStory", limits(item("Use 0.333… litres.", shape="word.three-quantities", face_kind="story")))

    def test_story_algebra_includes_written_polynomial_coefficients(self):
        story = item("A mat has area 25x^2 + 20x.", "5x+4", "word.polynomial-quotient", "simplified-expression", "story")
        story["question"] = {"form": "rectangle", "total": "25x^2+20x", "divisor": "5x"}
        self.assertEqual(gate.numeric_metrics(story)["integerCoefficient"], 25)
        self.assertEqual(gate.story_template(story), ("word.polynomial-quotient", "rectangle"))

    def test_progression_in_written_order_among_other_amounts(self):
        self.assertTrue(gate.progression(map(Fraction, [9, 2, 4, 6, 13])))
        self.assertFalse(gate.progression(map(Fraction, [9, 2, 7, 6, 13])))

    def test_first_operand_uses_the_fraction_that_is_printed(self):
        prompt = "x/7 + 5 = −2, x = □"
        self.assertEqual(gate.starter(prompt, gate.quantities(prompt), "eq.linear-exact"), "x/7")
        prompt = "x/5 = 8, x = □"
        self.assertEqual(gate.starter(prompt, gate.quantities(prompt), "eq.linear-exact"), "x/5")

    def test_polynomial_duplicate_key_ignores_term_order_and_letter_names(self):
        first = item("4 x^2 − 49 = □", shape="poly.factor-quadratic")
        first["question"] = {"polynomial": "4x^2-49"}
        reordered = item("−49 + 4 b^2 = □", shape="poly.factor-quadratic")
        reordered["question"] = {"polynomial": "-49+4b^2"}
        self.assertEqual(gate.factoring_polynomial_key(first), gate.factoring_polynomial_key(reordered))
        reordered["question"]["polynomial"] = "49-4b^2"
        self.assertNotEqual(gate.factoring_polynomial_key(first), gate.factoring_polynomial_key(reordered))

    def test_square_signature_preserves_missing_positions_and_normalizes_presentation(self):
        exercise = item("", shape="poly.factoring-coefficients")
        exercise["question"] = {"method": "square", "expression": "x^2-mx+16=(x-n)^2"}
        first = gate.square_task_signature(exercise)
        exercise["question"]["expression"] = "(t-n)^2=16-mt+t^2"
        self.assertEqual(first, gate.square_task_signature(exercise))
        exercise["question"]["expression"] = "(t-n)^2=m-8t+t^2"
        self.assertEqual(gate.square_task_signature(exercise), ("middle", "-", 8))
        exercise["question"]["expression"] = "(t-4)^2=t^2-mt+n"
        self.assertEqual(gate.square_task_signature(exercise), ("binomial", "-", 4))

    def test_strip_ladder_uses_full_length_and_reconstructs_the_area(self):
        strip = item("It is made of 2 identical strips side by side. Each runs the full length.",
                     "2x+3", "word.polynomial-quotient", "simplified-expression")
        strip["question"] = {"form": "strip-width", "divisor": "2x", "strips": 2, "total": "8x^2+12x"}
        square = item("Find its side length in centimetres.", shape="word.factored-measure")
        square["question"] = {"form": "square-side"}
        face = {"page": 320, "items": [strip, square]}
        self.assertIsNone(gate.geometry_story_ladder_issue(face))
        strip["answer"][0]["value"] = "2x+1"
        self.assertIn("reproduce", gate.geometry_story_ladder_issue(face))
        self.assertIn("earlier review", gate.geometry_story_ladder_issue({"page": 320, "items": [square, strip]}))

    def test_first_teaching_front_needs_a_fixed_model_for_its_actual_procedure(self):
        lesson = item("(x−3)^2", shape="poly.expand-identity")
        face = {"items": [lesson], "solution": ["Solution"], "fixedSolution": True, "solutionProblems": [lesson]}
        self.assertIsNone(gate.first_teaching_model_issue(face))
        face["solutionProblems"] = [item("x^2+3x+2", shape="poly.factor-quadratic")]
        self.assertIn("first new procedure", gate.first_teaching_model_issue(face))
        face["fixedSolution"] = False
        self.assertIn("fixed worked Solution", gate.first_teaching_model_issue(face))

    def test_mixed_like_terms_cover_both_letter_counts_and_coefficient_kinds(self):
        mixed = [item(expression) for expression in ("3x + 6x - x", "2a - 3b + 4a", "x/3 + 4x/5", "a + b/3 - a/5")]
        self.assertIsNone(gate.early_review_ladder_issue({"page": 9, "items": mixed}))
        mixed[-1]["prompt"] = "3x/5 + 4x/7"
        self.assertIn("one-letter and two-letter", gate.early_review_ladder_issue({"page": 9, "items": mixed}))

    def test_fraction_equation_review_precedes_the_later_mixed_work(self):
        givens = ["(1/3)x + 4 = (2/5)x + 3", "(x + 3)/3 = (2x - 1)/4", "x/2 + 2 = 5", "(x + 6)/2 + (x - 5)/3 = 3"]
        items = [dict(item(prompt, shape="eq.linear-exact"), question={"equation": prompt}) for prompt in givens]
        face = {"page": 38, "items": items}
        self.assertIsNone(gate.early_review_ladder_issue(face))
        items[0], items[2] = items[2], items[0]
        self.assertIn("earlier review", gate.early_review_ladder_issue(face))

    def test_weight_story_front_requires_two_mixtures(self):
        mixtures = item("3 steel pins and 1 of the brass pins weigh 34 g. 1 of the steel pins and 3 brass pins weigh 46 g. Find each item's weight.",
                        shape="word.two-equations")
        difference = item("There are 18 buns and rolls altogether. There are 12 more buns than rolls. How many are there of each kind?",
                          shape="word.two-equations")
        self.assertIsNone(gate.equation_story_ladder_issue({"page": 203, "items": [mixtures, mixtures]}))
        self.assertIn("mixture weights", gate.equation_story_ladder_issue({"page": 203, "items": [mixtures, difference]}))

    def test_real_prism_is_a_distinct_story_template(self):
        figure = item("Write the volume of a rectangular tray.", "12x^3", "word.monomial-measure", "simplified-expression", "story")
        figure["question"] = {"length": 2, "width": 2, "height": 3}
        self.assertEqual(gate.story_template(figure), ("word.monomial-measure", "prism"))
        del figure["question"]["height"]
        self.assertEqual(gate.story_template(figure), ("word.monomial-measure", "rectangle"))

    def test_story_counts_cover_inputs_and_intermediate_work(self):
        story = item("There are 2/3 screws in the tray.", shape="word.three-quantities", face_kind="story")
        story["steps"] = ["Each bin has 1 1/2 pegs.", "Measure 0.25 L of paint.", "There are 3 books."]
        self.assertEqual(list(gate.bad_story_counts(story)), ["2/3 screws", "1 1/2 pegs"])

    def test_discrete_steps_reject_a_fractional_percentage_allocation(self):
        story = item("A shop has 8 cups and plates. It displays 50% of the cups and 25% of the plates. The other 5 items are in storage. Find the original counts.",
                     shape="word.two-equations", face_kind="fields")
        story["answer"] = [{"value": "4", "unit": "cups"}, {"value": "4", "unit": "plates"}]
        self.assertTrue(gate.discrete_story_steps(story)[0])
        story["answer"][0]["value"], story["answer"][1]["value"] = "3", "5"
        self.assertFalse(gate.discrete_story_steps(story)[0])

    def test_discrete_steps_check_intermediate_arithmetic(self):
        story = item("Split 5 pens equally between 2 groups, then give each group one more pen. How many are in each group?",
                     "3", shape="story", face_kind="story")
        story["question"] = {"unit": "pens", "slots": [{"name": "pens", "value": 5}],
                             "solver": {"op": "+", "left": {"op": "÷", "left": {"slot": "pens"}, "right": {"number": 2}},
                                        "right": {"number": 1}}}
        self.assertFalse(gate.discrete_story_steps(story)[0])
        story["question"]["slots"][0]["value"] = 4
        story["prompt"] = story["prompt"].replace("Split 5", "Split 4")
        self.assertTrue(gate.discrete_story_steps(story)[0])

    def test_trivial_prompts_include_groups_lcm_and_decimal_parts(self):
        self.assertEqual([x[0] for x in gate.trivial_inputs(item("1.23 − 0.23"))],
                         ["decimal minus its decimal part"])
        self.assertEqual([x[0] for x in gate.trivial_inputs(item("(1/5 + 4/5) × 2"))],
                         ["group evaluates to a whole"])
        self.assertEqual([x[0] for x in gate.trivial_inputs(item("LCM(2, 4, 7)", shape="lcm.multiple"))],
                         ["redundant LCM operand"])
        self.assertEqual([x[0] for x in gate.trivial_inputs(item("x = 3/5 + 2/5, x = □"))],
                         ["right side evaluates to a whole"])
        self.assertEqual([x[0] for x in gate.trivial_inputs(item("4.250 + 3.4"))], ["trailing decimal zero"])

    def test_opener_is_bounded_by_solution_inputs(self):
        solution = item("8x + x/5")
        self.assertEqual(gate.opener_comparison([item("8x + x/5")], solution)[2], {})
        self.assertEqual(gate.opener_comparison([item("9x + x/6")], solution)[2],
                         {"largestInput": (9, 8), "commonDenominator": (6, 5), "integerCoefficient": (9, 8),
                          "fractionalCoefficientDenominator": (6, 5)})
        self.assertIsNone(gate.opener_comparison([item("8x + x/5")], None)[1])

    def test_checks_global_and_question_local_directions(self):
        algebra = item("4x^2-9", shape="poly.factor-quadratic")
        story = item("Find its side length in centimetres.", shape="word.factored-measure")
        page = {"instruction": "Factor completely.", "items": [algebra, story]}
        self.assertEqual(list(gate.unmatched_directions(page)), [])
        page["instruction"] = "Solve for x."
        story["prompt"] = "A square tile is on the table."
        self.assertEqual([exercise for exercise, _ in gate.unmatched_directions(page)], [algebra, story])

    def test_weight_stories_check_elimination_ladder_and_the_recovered_total(self):
        prompt = ("Mix A has 3 ceramic tiles and 4 metal clips. It weighs 40 g. "
                  "Mix B has 5 of the ceramic tiles and 6 of the metal clips. "
                  "Two copies of mix B weigh 124 g altogether. Find the weight of each kind in grams.")
        story = item(prompt, shape="word.two-equations", face_kind="fields")
        story["answer"] = [{"kind": "quantity", "value": value, "unit": "g"} for value in ("4", "7")]
        story["rowId"] = "b-practice-10"
        self.assertIsNone(gate.mixture_problem(80, story))
        self.assertIn("scaling", gate.mixture_problem(79, story))
        story["prompt"] = prompt.replace("124 g", "123 g")
        self.assertIn("Recover", gate.mixture_problem(80, story))

    def test_bundle_comparison_must_change_more_than_one_count(self):
        self.assertIsNone(gate.recovered_weight("Mix C weighs 3 g more than mix A.", "C", 20, [2, 3, 4], [3, 3, 4]))
        self.assertEqual(gate.recovered_weight("Mix C weighs 3 g more than mix A.", "C", 20, [2, 3, 4], [3, 2, 4]), 23)

    def test_relational_story_ladder_requires_review_first_and_matched_subtraction(self):
        review = item("There are 19 novels and journals in all. After donating 5 novels, the counts match. Find the original counts.",
                      shape="word.two-equations")
        practice = item("4 wooden cubes and 3 of the rubber cubes weigh 40 g. 5 of the wooden cubes and 3 rubber cubes weigh 47 g. Find each item's weight.",
                        shape="word.two-equations")
        page = {"page": 60, "items": [review, practice]}
        self.assertIsNone(gate.relational_ladder_issue(page))
        page["items"].reverse()
        self.assertIn("earlier case", gate.relational_ladder_issue(page))
        page["items"].reverse()
        practice["prompt"] = practice["prompt"].replace("3 rubber", "2 rubber")
        self.assertIn("matched quantity", gate.relational_ladder_issue(page))

    def test_separate_removals_and_transfers_are_different_templates(self):
        removal = item("The wood tray and steel tray held 26 items in all. Remove 6 from the wood tray and 4 from the steel tray. The counts match. Find the original counts.",
                       shape="word.two-equations")
        transfer = item("The red bin and blue bin held 14 items altogether. Move 2 from the red bin to the blue bin and their counts match. Find the original counts.",
                        shape="word.two-equations")
        self.assertIsNone(gate.relational_ladder_issue({"page": 99, "items": [transfer, removal]}))
        self.assertIsNotNone(gate.relational_ladder_issue({"page": 99, "items": [transfer, transfer]}))

    def test_mixed_story_direction_requires_each_question_to_name_its_task(self):
        direction = "Read each problem. Show your work."
        about_counts = item("How many of each are there?", shape="word.count-and-total")
        about_weights = item("Write an equation for each mix. Find the weight of each kind in grams.",
                             shape="word.two-equations")
        face = {"page": 204, "instruction": direction, "items": [about_counts, about_weights]}
        self.assertEqual(gate.ruled_directions(face), [])
        about_weights["prompt"] = "Find the weight of each kind in grams."
        self.assertEqual([issue[0] for issue in gate.ruled_directions(face)], ["question-local direction"])
        face["instruction"] = "Write two equations for each story."
        self.assertIn("ruled page direction", [issue[0] for issue in gate.ruled_directions(face)])

    def test_mixed_polynomial_direction_rejects_an_unlisted_task(self):
        face = {"page": 250, "instruction": "Expand or divide as shown. Simplify each answer.",
                "items": [item("x^2+x", shape="poly.factor-gcf")]}
        self.assertEqual([issue[0] for issue in gate.ruled_directions(face)], ["ruled page tasks"])

    def test_fraction_totals_and_fraction_expressions_have_separate_models(self):
        totals = item("(x+2y)/3=13/3;(3x-y)/4=18/4", shape="system.linear")
        expressions = item("(x+1)/2=(y+2)/3;(x+2)/3=(y+3)/4", shape="system.linear")
        self.assertNotEqual(gate.skill(totals), gate.skill(expressions))

    def test_detects_leaked_variable_but_allows_a_different_named_target(self):
        question = item("The label says x = 4. What is x?", "4", shape="story")
        part = {"name": "x", "value": "4"}
        self.assertTrue(gate.answer_in_question(question, part))
        question["prompt"] = "The label says x = 4. What is y?"
        self.assertFalse(gate.answer_in_question(question, part))

    def test_literal_equation_duplicates_ignore_equality_direction(self):
        one = item("x − b = a, x = □", "a+b", "eq.literal", "simplified-expression")
        reversed_copy = item("a = x − b, x = □", "a+b", "eq.literal", "simplified-expression")
        other = item("a = x − c, x = □", "a+c", "eq.literal", "simplified-expression")
        self.assertEqual(gate.literal_equation_key(one), gate.literal_equation_key(reversed_copy))
        self.assertNotEqual(gate.literal_equation_key(one), gate.literal_equation_key(other))
        self.assertEqual(gate.starter(one["prompt"], [], "eq.literal"), "x")
        self.assertEqual(gate.starter(reversed_copy["prompt"], [], "eq.literal"), "a")

    def test_mismatched_story_answer_fields_fail(self):
        example = item("Write the length as a simplified expression.", shape="word.polynomial-quotient")
        self.assertEqual([a for a, _ in gate.story_answer_issues(example)], ["expression requested"])
        example = item("How many of each are there?", shape="word.count-and-total")
        self.assertEqual([a for a, _ in gate.story_answer_issues(example)], ["two quantities requested"])

    def test_two_factoring_tasks_need_their_own_fixed_models(self):
        middle = item("Find the middle coefficient.", shape="poly.factoring-coefficients")
        factors = item("Complete the factors.", shape="poly.factoring-coefficients")
        middle["question"]["method"] = "middle"
        factors["question"]["method"] = "prime"
        face = {"solution": ["Solution"], "fixedSolution": True, "solutionProblems": [middle, factors]}
        self.assertTrue(gate.factoring_solution_matches(face))
        self.assertNotEqual(gate.skill(middle), gate.skill(factors))
        face["solutionProblems"] = [middle, middle]
        self.assertFalse(gate.factoring_solution_matches(face))

    def test_opener_compares_givens_and_still_enforces_caps_on_answers(self):
        worked = item("x - b = c", "b+c", "eq.literal", "simplified-expression")
        practice = item("x - c = c", "2c", "eq.literal", "simplified-expression")
        self.assertEqual(gate.opener_comparison([practice], worked)[2], {})
        practice["answer"][0]["value"] = "13c"
        self.assertEqual(gate.opener_comparison([practice], worked)[2], {})
        self.assertNotIn("integerCoefficient", limits(practice))

    def test_missing_evidence_is_not_zero_findings(self):
        atlas = {"head": "sample-head", "bankSha256": "sample-bank", "pages": []}
        found = gate.report_for(atlas, {"topics": {}}, {"lines": []}, {})
        self.assertFalse(found["passed"])
        self.assertEqual(found["observedFaces"], 0)
        self.assertGreaterEqual(len(found["omissions"]["bundle"]), 800)

    def test_each_procedure_needs_a_fixed_solution_where_it_first_appears(self):
        def system(prompt, values, row="a-practice-01-1"):
            question = item(prompt, shape="system.linear")
            question["answer"] = [{"name": name, "kind": "fraction", "value": value} for name, value in zip("xyz", values)]
            question["rowId"] = row
            return question
        def face(number, items, solution=None):
            page = {"region": "CA", "page": number, "side": "front" if number % 2 else "back",
                    "instruction": "Solve each system.", "items": items, "solution": [], "solutionProblems": []}
            if solution:
                page.update(solution=["Solution", solution["prompt"]], solutionProblems=[solution], fixedSolution=True)
            return page
        taught = system("x+2y+3z=14;2x+3y+3z=17;4x+y+3z=15", ["1", "2", "3"])
        matched = system("x+2y+3z=20;2x+3y+3z=27;4x+y+3z=19", ["2", "3", "4"])
        scaled = system("x+3y+2z=11;3x-3y+6z=21;4x+2y+6z=28", ["2", "1", "3"])
        faces = {("CA", 141): face(141, [matched], taught), ("CA", 143): face(143, [matched]),
                 ("CA", 145): face(145, [scaled])}
        self.assertEqual(gate.solution_coverage_issue(faces[("CA", 143)], faces), (None, {"remove one letter from two pairs": 141}))
        issue, _ = gate.solution_coverage_issue(faces[("CA", 145)], faces)
        self.assertIn("'multiply before removing a letter' without a fixed Solution", issue)
        faces[("CA", 145)] = face(145, [scaled], scaled)
        self.assertIsNone(gate.solution_coverage_issue(faces[("CA", 145)], faces)[0])
        expansion = item("(x+1)(x+2)", "x^2+3x+2", "poly.expand-product", "simplified-expression")
        expansion["question"] = {"product": "(x+1)(x+2)"}
        faces[("CA", 147)] = face(147, [scaled], expansion)
        self.assertIn("different procedure", gate.solution_coverage_issue(faces[("CA", 147)], faces)[0])
        story = item("Two baskets hold 44 ribbons in all. Moving 7 ribbons makes the counts match.", shape="story")
        story["question"] = {"slots": [{"name": "total"}, {"name": "moved"}]}
        self.assertIn("'story: transfer'", gate.solution_coverage_issue(face(197, [story]), faces)[0])

    def test_later_sheets_must_climb_from_the_previous_step(self):
        def system(prompt, values, row):
            question = item(prompt, shape="system.linear")
            question["answer"] = [{"name": name, "kind": "fraction", "value": value} for name, value in zip("xyz", values)]
            question["rowId"] = row
            question["question"] = {"equations": prompt.split(";")}
            return question
        def face(number, items, solution=None):
            return {"region": "CA", "page": number, "side": "front" if number % 2 else "back", "instruction": "Solve.",
                    "items": items, "solution": ["Solution"] if solution else [], "solutionProblems": [solution] if solution else [],
                    "fixedSolution": bool(solution)}
        ladder = {number: {"sheet": (number - 141) // 2 + 1, "step": ""} for number in range(141, 161)}
        positive = system("x+3y+2z=24;3x-4y+6z=46;4x+2y+6z=66", ["8", "2", "5"], "a-practice-03-1")
        negative = system("2x+3y+4z=17;-x+3y+2z=12;4x+3y+z=3", ["-1", "1", "4"], "a-practice-04-1")
        early_negative = system("x+3y+2z=4;3x-4y+6z=51;4x+2y+6z=30", ["-3", "-3", "8"], "a-practice-03-1")
        review = system("4x+y+2z=44;3x+3y+2z=41;x+2y+2z=25", ["7", "2", "7"], "b-review-02-1")
        faces = {("CA", 145): face(145, [positive]), ("CA", 146): face(146, [review, positive]),
                 ("CA", 147): face(147, [negative]), ("CA", 148): face(148, [review, negative])}
        issue, proof = gate.progression_issue(faces[("CA", 147)], faces, ladder)
        self.assertIsNone(issue)
        self.assertEqual(proof, {"kind": "new form", "form": "negative"})
        faces[("CA", 145)] = face(145, [early_negative])
        self.assertEqual(gate.progression_issue(faces[("CA", 147)], faces, ladder)[1]["kind"], "form on every row")
        faces[("CA", 146)] = face(146, [review, early_negative])
        self.assertIn("already practises negative", gate.progression_issue(faces[("CA", 147)], faces, ladder)[0])
        faces[("CA", 148)] = face(148, [review, negative], negative)
        self.assertIn("without a worked panel", gate.progression_issue(faces[("CA", 148)], faces, ladder)[0])
        mix = {("CA", 173): face(173, [positive, positive])}
        mix_ladder = {173: {"sheet": 7, "step": ""}, 161: {"sheet": 1}}
        self.assertIn("at least two earlier steps", gate.progression_issue(mix[("CA", 173)], {**faces, **mix, ("CA", 171): face(171, [positive])}, mix_ladder)[0])

    def test_repeated_steps_need_larger_values(self):
        def transfer(total, row):
            story = item(f"There are {total} pens. There are 4 more red pens than blue pens. How many red pens are there?",
                         shape="word.two-equations")
            story["rowId"] = row
            return story
        def face(number, items):
            return {"region": "CA", "page": number, "side": "front" if number % 2 else "back", "instruction": "Solve.",
                    "items": items, "solution": [], "solutionProblems": []}
        ladder = {number: {"sheet": (number - 201) // 2 + 1, "step": ""} for number in range(201, 221)}
        faces = {("CA", 205): face(205, [transfer(40, "a")]), ("CA", 206): face(206, [transfer(30, "r"), transfer(44, "b")]),
                 ("CA", 207): face(207, [transfer(90, "a")])}
        issue, proof = gate.progression_issue(faces[("CA", 207)], faces, ladder)
        self.assertIsNone(issue)
        self.assertEqual(proof["kind"], "larger values")
        faces[("CA", 207)] = face(207, [transfer(42, "a")])
        self.assertIn("larger values", gate.progression_issue(faces[("CA", 207)], faces, ladder)[0])

    def test_story_solutions_need_a_named_unknown_and_a_matching_equation(self):
        def face(number, lines, slots, value, unit):
            problem = item("A story.", value, "story", "quantity", "story")
            problem["answer"][0]["unit"] = unit
            problem["question"] = {"slots": [{"name": name, "value": given} for name, given in slots]}
            return {"page": number, "fixedSolution": True, "solution": ["Solution", "A story.", *lines], "solutionProblems": [problem]}
        beads = [("count", 12), ("groups", 2)]
        worked = ["Let x be the number of beads in one tray.", "2x = 12", "x = 6", "6 beads"]
        self.assertIsNone(gate.story_solution_issue(face(191, worked, beads, "6", "beads")))
        self.assertIn("name the unknown", gate.story_solution_issue(face(191, ["12 ÷ 2 = 6", "6 beads"], beads, "6", "beads")))
        for lines, problem in (
            (["Let x be the number of beads in one tray.", "3x = 12", "x = 6", "6 beads"], "not true"),
            (["Let x be the number of beads in one tray.", "x + x = 12", "x = 6", "6 beads"], "givens"),
            (["Let x be the number of beads in one tray.", "x = 6", "6 beads"], "givens"),
            (["Let x be the number of beads in one tray.", "2x = 12", "6 beads"], "end with x"),
            (["Let x be the number of trays.", "2x = 12", "x = 6", "6 beads"], "number of beads"),
            (["Let x be the number of beads in one tray.", "2x = 12", "x = 6", "6"], "answer and its unit"),
            (["Let x be the number of beads in one tray.", "12 ÷ 2 = 6", "x = 6", "6 beads"], "equation in x"),
        ):
            for number in (191, 195, 401):
                self.assertIn(problem, gate.story_solution_issue(face(number, lines, beads, "6", "beads")))
        sharing = face(199, ["Let x be the number of players. Add the 6 left over and subtract the 2 short.",
                             "3x + 6 = 5x − 2", "6 + 2 = 5x − 3x, so 2x = 8", "x = 4", "4 players"],
                       [("small", 3), ("extra", 6), ("large", 5), ("short", 2)], "4", "players")
        self.assertIsNone(gate.story_solution_issue(sharing))
        sharing["solution"][3] = "3x + 6 = 5x + 2"
        self.assertIn("not true", gate.story_solution_issue(sharing))

    def test_one_unknown_front_may_bridge_to_sharing_only_after_its_solution(self):
        def story(names):
            question = item("A story.", "4", "story", "quantity", "story")
            question["question"] = {"slots": [{"name": name, "value": 1} for name in names]}
            return question
        price, sharing = story(("total", "base", "groups")), story(("small", "large", "extra", "short"))
        page = {"page": 199, "fixedSolution": True, "items": [price, price, sharing], "solutionProblems": [sharing]}
        self.assertIsNone(gate.equation_story_ladder_issue(page))
        self.assertIn("bridges only", gate.equation_story_ladder_issue({**page, "solutionProblems": [price]}))
        self.assertIn("one unknown method", gate.equation_story_ladder_issue({**page, "items": [price, sharing, price]}))
        self.assertIn("one unknown method", gate.equation_story_ladder_issue({**page, "items": [sharing, sharing, sharing]}))
        self.assertIs(gate.bridge_row(page), sharing)
        self.assertIsNone(gate.bridge_row({**page, "page": 197}))
        difference = story(("total", "gap"))
        self.assertIn("sum and difference method", gate.equation_story_ladder_issue({**page, "page": 195, "items": [difference, difference, sharing]}))

    def test_face_rules_flag_negative_controls(self):
        a = item("1/2 + 9")
        b = item("0.50 + 4")
        c = item("x - 4", "0", shape="eq.linear-exact")
        page = {"region": "CA", "page": 1, "topic": "8-1", "sheet": "sheet", "side": "front",
                "title": "Unapproved wording", "solution": ["Try this"], "note": [],
                "instruction": gate.PLACEHOLDER, "items": [a, b, c]}
        atlas = {"head": "h", "bankSha256": "b", "pages": [page]}
        line = {"unicaPage": 1, "code": "8-1", "side": "a", "sheet": 1, "role": "example", "step": "Solve."}
        found = gate.report_for(atlas, {"topics": {"8-1": {"title": "Approved wording"}}}, {"lines": [line]}, {})
        self.assertFalse(found["passed"])
        for rule, check in (
            ("R1", "same or one changed quantity"), ("R1", "equivalent numeric spelling"),
            ("R2", "approved title"), ("R2", "approved worked opener"), ("R4", "zero answer"),
            ("R7", "missing next directions"),
        ):
            self.assertIn(check, [entry["check"] for entry in found["findings"][rule]])

    def test_regional_spelling_flags_each_locale_and_ignores_spelling_only_solution_differences(self):
        def face(region, solution, printed, unit="litres"):
            question = item("A tank holds 6 litres more than a jug. How many litres?", "8", "story", "quantity", "story")
            question["answer"][0]["unit"] = unit
            return {"region": region, "page": 1, "topic": "8-1", "sheet": "sheet", "side": "front", "title": "Approved wording",
                    "solution": solution, "note": [], "instruction": "Write each value in its labelled box.", "items": [question],
                    "printedText": [{"role": role, "id": role, "text": text} for role, text in printed]}
        line = {"unicaPage": 1, "code": "8-1", "side": "a", "sheet": 1, "role": "example", "step": "Solve."}
        def r8(*pages):
            found = gate.report_for({"head": "h", "bankSha256": "b", "pages": list(pages)},
                                    {"topics": {"8-1": {"title": "Approved wording"}}}, {"lines": [line]}, {})
            model_omissions = [o for o in found["omissions"].get("R8", []) if o["check"] != "printedSpelling"]
            return found["findings"].get("R8", []), model_omissions, found["findings"].get("R2", [])
        clean_ca = face("CA", ["Solution", "Fill 3 litres in centimetres."], [("question", "6 litres"), ("example", "Fill 3 litres in centimetres.")])
        us_litres = face("US", ["Solution", "Fill 3 liters in centimeters."], [("question", "6 litres"), ("example", "Fill 3 liters in centimeters.")], "liters")
        ca_liters = face("CA", ["Solution", "Fill 3 litres in centimetres."], [("question", "6 liters"), ("heading", "Labeled boxes")])
        found, missing, _ = r8(clean_ca)
        self.assertEqual((found, missing), ([], []))
        found, _, _ = r8(us_litres)
        self.assertEqual(sorted((f["region"], f["current"], f["proposed"]) for f in found),
                         [("US", "labelled", "labeled"), ("US", "litres", "liters")])
        found, _, _ = r8(ca_liters)
        self.assertEqual(sorted((f["current"], f["proposed"]) for f in found), [("Labeled", "labelled"), ("liters", "litres")])
        us_unit = face("US", [], [("question", "6 liters")], "litres")
        us_unit["instruction"] = "Write each value in its labeled box."
        found, _, _ = r8(us_unit)
        self.assertEqual([(f["check"], f["current"]) for f in found], [("regional spelling in answer unit 1", "litres")])
        unseen = face("US", [], [])
        del unseen["printedText"]
        unseen["instruction"] = "Write each value in its labeled box."
        unseen["items"][0]["answer"][0]["unit"] = "liters"
        self.assertEqual([m["check"] for m in r8(unseen)[1]], ["printedText"])
        us_clean = face("US", ["Solution", "Fill 3 liters in centimeters."], [("example", "Fill 3 liters in centimeters.")], "liters")
        us_clean["instruction"] = "Write each value in its labeled box."
        us_clean["page"] = clean_ca["page"]
        locale_r2 = [f for f in r8(clean_ca, us_clean)[2] if f["check"] == "Solution varies by locale"]
        self.assertEqual(locale_r2, [])
        us_clean["solution"] = ["Solution", "Fill 4 liters in centimeters."]
        self.assertEqual(len([f for f in r8(clean_ca, us_clean)[2] if f["check"] == "Solution varies by locale"]), 1)
        self.assertEqual(gate.to_source_spelling("Centimeters, LITERS and a labeled center"), "Centimetres, LITRES and a labelled centre")
        self.assertEqual(gate.regional_hits("US", "They walk to Harbour Centre. Centre the colourful label."),
                         [("Centre", "center"), ("colourful", "colorful")])
        self.assertEqual(gate.regional_hits("CA", "The parking meter reads 3 meters long."), [("meters", "metres")])
        self.assertFalse([ca for ca, _ in gate.R8_PAIRS if re.search(r"re(?:ed|ing|ful|less)$|ee", ca)])

    def test_print_evidence_covers_story_solution_rows_wraps_and_spelling(self):
        solution = item("Share 12 beads between 2 trays. How many beads go in one tray?", "6", "story", "quantity", "story")
        page = {"region": "US", "page": 195, "topic": "8-1", "sheet": "s", "side": "front", "title": "Approved wording",
                "template": gate.STORY_SOLUTION_ROWS, "solution": ["Solution"], "note": [], "instruction": "Read each problem.",
                "items": [item("x + 1 = 4")], "solutionBox": {"x": 0, "y": 0, "w": 1, "h": 1}, "solutionProblems": [solution],
                "printedText": [{"role": "question", "id": "q", "text": "x + 1 = 4"}]}
        line = {"unicaPage": 195, "code": "8-1", "side": "a", "sheet": 3, "role": "practice", "step": "Solve."}
        def physical(evidence):
            found = gate.report_for({"head": "h", "bankSha256": "b", "pages": [page]}, {"topics": {"8-1": {"title": "Approved wording"}}},
                                    {"lines": [line]}, {"head": "h", "bankSha256": "b", "faces": {"US:195": evidence}})
            return {(rule, o["check"]) for rule in ("R6", "R8") for o in found["omissions"].get(rule, [])}, found["findings"]
        missing, _ = physical({})
        self.assertTrue({("R6", "storyRowGeometry"), ("R6", "solutionLines"), ("R8", "printedSpelling")} <= missing)
        proven = {k: True for k in ("measuredRows", "measuredEquals", "solutionPadding", "solutionLines", "storyRowGeometry", "printedSpelling")}
        missing, _ = physical(proven)
        self.assertFalse({("R6", "storyRowGeometry"), ("R6", "solutionLines"), ("R8", "printedSpelling")} & missing)
        _, findings = physical({**proven, "storyRowGeometry": False, "printedSpelling": False})
        self.assertIn("storyRowGeometry", [f["check"] for f in findings["R6"]])
        self.assertIn("printedSpelling", [f["check"] for f in findings["R8"]])


if __name__ == "__main__":
    unittest.main()
