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

    if (course.canvas_course_id) {
      this._view.showRefreshButton(async () => {
        const { people, changes } = await this._model.refreshPeople(this._courseId);
        this._view.renderPeople(people);
        this._view.showRefreshSummary(changes);
      });
    }

    this._view.renderAddForm();

    this._view.onUnlink(async (canvasUserId) => {
      try {
        await this._model.unlinkClaim(this._courseId, canvasUserId);
        const { people } = await this._model.getCoursePeople(this._courseId);
        this._view.renderPeople(people);
      } catch (err) {
        this._view.showError(err.message);
      }
    });

    this._view.onAdd(async (data) => {
      await this._model.addPerson(this._courseId, data);
      const { people } = await this._model.getCoursePeople(this._courseId);
      this._view.renderPeople(people);
    });

    this._view.onEdit(async (personId, data) => {
      await this._model.updatePerson(this._courseId, personId, data);
      const { people } = await this._model.getCoursePeople(this._courseId);
      this._view.renderPeople(people);
    });

    this._view.onRemove(async (personId) => {
      await this._model.removePerson(this._courseId, personId);
      const { people } = await this._model.getCoursePeople(this._courseId);
      this._view.renderPeople(people);
    });
  }
}

new CourseDetailController().init();
