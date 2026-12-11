import { CourseDetailModel } from './model.js';
import { CourseDetailView } from './view.js';

class CourseDetailController {
  constructor() {
    this._model = new CourseDetailModel();
    this._view = new CourseDetailView();
    this._courseId = null;
  }

  async init() {
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id) {
      window.location.href = '/admin/courses/';
      return;
    }
    this._courseId = id;

    const user = await this._model.getMe();
    if (!user.isAdmin) {
      window.location.href = '/';
      return;
    }
    this._view.showUser(user);

    let course;
    try {
      const [courseData, { people }] = await Promise.all([
        this._model.getCourse(id),
        this._model.getCoursePeople(id),
      ]);
      course = courseData.course;
      this._view.renderCourse(course);
      this._view.renderPeople(people);
    } catch (err) {
      this._view.showError(err.message);
      return;
    }

    this._model.getOrgPolicy(id)
      .then(({ orgPolicy }) => this._view.renderOrgPolicy(course.github_org, orgPolicy))
      .catch(() => {}); // advisory only

    this._view.renderAddForm();

    this._view.onAdd(async (data) => {
      const { orgMembership } = await this._model.addPerson(this._courseId, data);
      const { people } = await this._model.getCoursePeople(this._courseId);
      this._view.renderPeople(people);
      return { orgMembership };
    });

    this._view.onBulkAdd(async (people) => {
      const { results } = await this._model.bulkAddPeople(this._courseId, people);
      const { people: roster } = await this._model.getCoursePeople(this._courseId);
      this._view.renderPeople(roster);
      return results;
    });

    this._view.onRemove(async (personId) => {
      await this._model.removePerson(this._courseId, personId);
      const { people } = await this._model.getCoursePeople(this._courseId);
      this._view.renderPeople(people);
    });
  }
}

new CourseDetailController().init();
