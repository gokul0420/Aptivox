from app.services import token_coach
from app.services.similarity import cosine, is_exact_repeat, new_information_ratio, shingle_overlap

STATEMENT = (
    "Given an integer array nums and an integer k, return the k most frequent elements. "
    "You may return the answer in any order. The answer is guaranteed to be unique."
)


def test_spec_example_of_poor_improvement_is_detected():
    a, b, c = "Solve Two Sum.", "Solve Two Sum correctly.", "Please solve Two Sum correctly."
    assert cosine(a, b) >= 0.85
    assert cosine(b, c) >= 0.85
    assert new_information_ratio([a, b], c) == 0.0


def test_exact_repeat_ignores_case_and_punctuation():
    assert is_exact_repeat("Fix the bug!", "fix the bug")


def test_distinct_prompts_are_not_similar():
    a = "Write top_k_frequent using a heap, O(n log k), handle negative numbers"
    b = "The test 'k equals unique count' fails: expected [1,2,3] got [1,2]. Why does the slice drop one?"
    assert cosine(a, b) < 0.5


def test_restated_statement_triggers_warning_with_token_count():
    prompt = "Here is the task again: " + STATEMENT + " Please solve it."
    assert shingle_overlap(STATEMENT, prompt) > 0.9
    coaching = token_coach.analyze(
        user_text=prompt,
        statement=STATEMENT,
        current_code=None,
        charged=900,
        completion_tokens=200,
        previous_charged=[300, 320],
        similarity_to_prev=0.2,
        prev_seq=2,
    )
    kinds = {w["kind"] for w in coaching.warnings}
    assert "restated_statement" in kinds
    assert "high_consumption" in kinds
    assert token_coach.HINT_STATEMENT in coaching.hints
    high = next(w for w in coaching.warnings if w["kind"] == "high_consumption")
    assert "re-pasted the problem statement" in high["message"]
